const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fixturesDir = process.env.FHIR_TEST_FIXTURES;
if (!fixturesDir) throw new Error('Set FHIR_TEST_FIXTURES to the downloaded browser-library directory.');
process.chdir(path.join(__dirname, '..'));
const html = fs.readFileSync('index.html', 'utf8');
const ips = fs.readFileSync('ips.js', 'utf8');
const shl = fs.readFileSync('shl.js', 'utf8');
const qr = fs.readFileSync(path.join(fixturesDir, 'qrcode.js'), 'utf8');
const jose = fs.readFileSync(path.join(fixturesDir, 'jose.mjs'), 'utf8');
const launch = fs.readFileSync('launch.html', 'utf8');
const library = fs.readFileSync(path.join(fixturesDir, 'app-fhir-client.js'), 'utf8');
const base = 'https://fhir.test/r4/';
const code = (text, value, system = 'http://loinc.org') => ({ text, coding: [{ code: value, system }] });
const patient = { resourceType: 'Patient', id: 'p1', name: [{ given: ['Fictional'], family: 'Patient' }], gender: 'female', birthDate: '1980-02-02' };
const subject = { reference: 'Patient/p1' };
const date = '2025-03-01T08:00:00Z';
const measurement = (number, unit) => ({ valueQuantity: { value: number, unit } });
const obs = (name, id, fields) => ({ resourceType: 'Observation', subject, code: code(name, id), effectiveDateTime: date, ...fields });
const week9 = [
  obs('Height', '8302-2', measurement(175, 'cm')),
  obs('Pressure', '85354-9', {component: [
    {code: code('Systolic', '8480-6'), ...measurement(120, 'mmHg')},
    {code: code('Diastolic', '8462-4'), ...measurement(78, 'mmHg')}
  ]}),
  obs('HDL', '2085-9', measurement(56, 'mg/dL')),
  obs('LDL', '13457-7', measurement(99, 'mg/dL'))
];
const bundle = (resources, next) => ({resourceType: 'Bundle', type: 'searchset', entry: resources.map(resource => ({resource})), link: next ? [{relation:'next',url:next}] : []});
const problem = (text, reference = 'Patient/p1') => ({resourceType:'Condition', id:'shared-id', subject:{reference}, code:{text}});
const laboratory = obs('Glucose', '2345-7', { ...measurement(92, 'mg/dL'), id:'lab-1', status:'final', performer:[{reference:'Patient/p1'}], category: [code('Laboratory', 'laboratory', 'http://terminology.hl7.org/CodeSystem/observation-category')] });
const fixtures = {
  AllergyIntolerance: [{ resourceType: 'AllergyIntolerance', id:'shared-id', patient: subject, code: {text:'Fictional allergen'} }],
  MedicationRequest: [{ resourceType:'MedicationRequest', id:'order-1', intent:'order', subject, medicationCodeableConcept: { text:'Example medication' }, status:'active' }],
  Immunization: [{ resourceType:'Immunization', id:'shot-1', occurrenceDateTime:'2025-02-10', patient:subject, vaccineCode: {text:'Example vaccine'}, status:'completed' }],
  Observation: [laboratory]
};
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    for (const scenario of ['success','empty','failure','later-failure','wrong-reference','cap','foreign-next','bp-ambiguous','week9-empty','week9-failure','signed-out','launch','med-reference','med-contained','med-unresolved','duplicate','optional-failed','optional-unresolved','share-success','share-create-fails','share-upload-fails','share-blocked','share-session-change','share-omission','wrong-demographics','wrong-recent','total-mismatch','malformed-next','entered-error','session-in-flight','share-expiration','share-disclosure','invalid-med-status','invalid-med-intent','unsupported-lab','linked-lab','identical-pages','conflict-forward','conflict-reverse','contradictory-values']) {
      const page = await browser.newPage({viewport:{width:320,height:700}});
      const requests = [], errors = [], hosting = [];
      if (scenario === 'share-expiration') await page.clock.install();
      let finishPending;
      let startPending;
      const pending = new Promise(resolve => { startPending = resolve; });
      const finish = new Promise(resolve => { finishPending = resolve; });
      const sandbox = scenario.startsWith('share-') || scenario === 'duplicate';
      const conflictingPages = ['conflict-forward','conflict-reverse'].includes(scenario);
      const serverUrl = sandbox ? 'https://launch.smarthealthit.org/v/r4/sim/ZmljdGlvbmFs/fhir' : base.slice(0,-1);
      const server = new URL(serverUrl);
      const state = { serverUrl, key:'mock-state', tokenResponse:{patient:'p1',access_token:'DO-NOT-SEND-SMART-TOKEN'}, expiresAt:Math.floor(Date.now()/1000)+7200 };
      const id = 'A'.repeat(43);
      const managementToken = 'B'.repeat(42)+'A';
      page.setDefaultTimeout(4500);
      console.log('RUN', scenario);
      page.on('pageerror', error => console.log('Page error:', error.message));
      page.on('pageerror', err => errors.push(err.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.pathname === '/shl.js') return route.fulfill({contentType:'application/javascript',body:shl});
        if (url.hostname === 'api.vaxx.link') {
          const headers = await route.request().allHeaders();
          const method = route.request().method();
          const body = route.request().postData();
          hosting.push({url,method,headers,body});
          const cors = {'access-control-allow-origin':'*','access-control-allow-methods':'POST, DELETE, OPTIONS','access-control-allow-headers':'content-type, authorization'};
          const fail = (scenario === 'share-create-fails' && url.pathname === '/api/shl') ||
            (scenario === 'share-upload-fails' && url.pathname.endsWith('/file'));
          return route.fulfill({status:fail ? 503 : 200,headers:cors,json:{id,managementToken}});
        }
        if (url.pathname === '/ips.js') return route.fulfill({contentType:'application/javascript',body:ips});
        if (url.hostname === 'app.test') return route.fulfill({contentType:'text/html',body:url.pathname.endsWith('launch.html') ? launch : html});
        if (url.hostname === 'cdn.jsdelivr.net') {
          const headers = {'access-control-allow-origin':'*'};
          if (url.pathname.includes('/qrcodejs@')) return route.fulfill({contentType:'application/javascript',headers,body:qr});
          if (url.pathname.includes('/jose@')) return route.fulfill({contentType:'application/javascript',headers,body:jose});
          const setup = scenario === 'launch' ? 'FHIR.oauth2.authorize = async options => {window.launchOptions = options}' :
            scenario === 'signed-out' ? 'FHIR.oauth2.ready = async () => {throw new Error("No session")}' :
            sandbox ? 'FHIR.oauth2.ready = async () => { const state = '+JSON.stringify(state)+'; sessionStorage.setItem("SMART_KEY", JSON.stringify(state.key)); sessionStorage.setItem(state.key, JSON.stringify(state)); return FHIR.client(state); }' :
            'FHIR.oauth2.ready = async () => { const state = '+JSON.stringify(state)+'; sessionStorage.setItem("SMART_KEY", JSON.stringify(state.key)); sessionStorage.setItem(state.key, JSON.stringify(state)); return FHIR.client(state); }';
          return route.fulfill({contentType:'application/javascript',body:library+'\n'+setup});
        }
        requests.push(url);
        const type = url.pathname.slice(server.pathname.length + 1).split('/')[0];
        const respond = (json, status = 200) => route.fulfill({status, json, headers:{'access-control-allow-origin':'*'}});
        if (url.hostname !== server.hostname) return respond({}, 500);
        if (type === 'Patient') {
          if (scenario === 'wrong-demographics') return respond({...patient,id:'p2'});
          if (scenario === 'share-disclosure') return respond({...patient,identifier:[{value:'fictional-id'}],telecom:[{system:'email',value:'fictional@example.test'}]});
          return respond(patient);
        }
        if (type === 'Medication') {
          if (scenario === 'med-unresolved') return respond({}, 403);
          return respond({resourceType:'Medication',id:'med-1',code:{coding:[{system:'http://www.nlm.nih.gov/research/umls/rxnorm',code:'1049630'}],text:'Referenced medication'}});
        }
        assert.equal(url.searchParams.get('patient'), 'p1');
        const number = Number(url.searchParams.get('page') || '1');
        const nextPage = number === 1 ? '?'+new URLSearchParams({...Object.fromEntries(url.searchParams),page:'2'}) : null;
        if (type === 'Observation' && (scenario === 'identical-pages' || conflictingPages)) {
          const recent = url.searchParams.has('code');
          const record = recent ? {...week9[2],id:'repeated-hdl'} : {...laboratory,id:'repeated-lab'};
          if (conflictingPages && (number === 1) === (scenario === 'conflict-forward')) {
            record.valueQuantity = {value:35,unit:'mg/dL'};
          }
          const result = number === 1 ? record : Object.fromEntries(Object.entries(record).reverse());
          return respond({...bundle([result],nextPage),total:1});
        }
        if (type === 'Observation' && scenario === 'contradictory-values') {
          const record = url.searchParams.has('code') ? week9[2] : laboratory;
          return respond(bundle([{...record,dataAbsentReason:{text:'not performed'}}]));
        }
        if (url.searchParams.has('code')) {
          if (scenario === 'session-in-flight') {
            startPending();
            await finish;
            return respond(bundle(week9));
          }
          if (scenario === 'wrong-recent') return respond(bundle([{...week9[0],subject:{reference:'Patient/p2'}}]));
          if (scenario === 'week9-empty') return respond(bundle([]));
          if (scenario === 'week9-failure') return respond({},500);
          const observations = scenario === 'bp-ambiguous' ? [
            obs('Systolic','8480-6',measurement(120,'mmHg')), obs('Systolic','8480-6',measurement(121,'mmHg')),
            obs('Diastolic','8462-4',measurement(78,'mmHg'))
          ] : week9;
          return respond(bundle(observations));
        }
        if (scenario === 'empty') return respond(bundle([]));
        if (['failure','share-blocked'].includes(scenario) && type === 'AllergyIntolerance') return respond({},403);
        if (type === 'Observation') assert.equal(url.searchParams.get('category'), 'http://terminology.hl7.org/CodeSystem/observation-category|laboratory');
        if (type === 'Immunization' && ['optional-failed','share-omission'].includes(scenario)) return respond({},500);
        if (type === 'Observation' && scenario === 'optional-unresolved') {
          return respond(bundle([{ ...laboratory, performer:[{reference:'Practitioner/unresolved'}] }]));
        }
        if (type === 'MedicationRequest' && scenario.startsWith('med-')) {
          const { medicationCodeableConcept, ...order } = fixtures.MedicationRequest[0];
          order.medicationReference = {reference:scenario === 'med-contained' ? '#med-1' : 'Medication/med-1'};
          if (scenario === 'med-contained') order.contained = [{resourceType:'Medication',id:'med-1',code:{text:'Contained medication'}}];
          return respond(bundle([order]));
        }
        if (type === 'MedicationRequest' && scenario === 'invalid-med-status') {
          return respond(bundle([{...fixtures.MedicationRequest[0],status:'bogus'}]));
        }
        if (type === 'MedicationRequest' && scenario === 'invalid-med-intent') {
          return respond(bundle([{...fixtures.MedicationRequest[0],intent:'bogus'}]));
        }
        if (type === 'Observation' && scenario === 'unsupported-lab') {
          const {valueQuantity, ...rest} = laboratory;
          return respond(bundle([{...rest,valueSampledData:{origin:{value:0},period:100,dimensions:1,data:'1 2'}}]));
        }
        if (type === 'Observation' && scenario === 'linked-lab') {
          const {valueQuantity, ...rest} = laboratory;
          return respond(bundle([{...rest,hasMember:[{reference:'Observation/member'}]}, {...laboratory,id:'member',valueQuantity:{value:45,unit:'mg/dL'}}]));
        }
        if (type !== 'Condition') return respond(bundle(fixtures[type]));
        if (scenario === 'total-mismatch') return respond({...bundle([]),total:3});
        if (scenario === 'malformed-next') return respond({...bundle([]),link:[{relation:'next'},{relation:'next',url:'?page=2'}]});
        if (scenario === 'entered-error') return respond(bundle([
          {...problem('Invalid diagnosis'),verificationStatus:{coding:[{code:'entered-in-error'}]}},
          {...problem('Historical diagnosis'),id:'historic',clinicalStatus:{coding:[{code:'resolved'}]}}
        ]));
        if (scenario === 'duplicate') return respond({...bundle([problem(number === 1 ? 'First result' : 'Conflicting result')],nextPage),total:1});
        if (scenario === 'wrong-reference') return respond(bundle([
          {...problem('Different patient','Patient/p2'),id:'wrong-patient'},
          {...problem('Different server','https://elsewhere.test/r4/Patient/p1'),id:'wrong-server'},
          {...problem('Missing reference',''),id:'missing-reference'},
          problem('Verified reference',base+'Patient/p1/_history/2')
        ]));
        if (scenario === 'later-failure' && number === 2) return respond({},500);
        const next = scenario === 'foreign-next' ? 'https://elsewhere.test/r4/Condition?patient=p1'
          : number === 1 || scenario === 'cap' ? '?patient=p1&page='+(number+1) : null;
        return respond(bundle([{...problem(number === 1 ? '<img src=x onerror=alert(1)>' : 'Page '+number), id:number===1 ? 'shared-id' : 'page-'+number}], next));
      });
      await page.goto('https://app.test/' + (scenario === 'launch' ? 'launch.html' : ''));
      if (scenario === 'wrong-demographics') {
        await page.getByText('The returned Patient does not match the authorized patient.').waitFor();
        assert(await page.locator('#record').isHidden());
        assert.equal(requests.length,1);
      } else if (scenario === 'session-in-flight') {
        await pending;
        await page.evaluate(() => {
          sessionStorage.setItem('SMART_KEY', JSON.stringify('new-session'));
          document.dispatchEvent(new Event('visibilitychange'));
        });
        finishPending();
        await page.locator('#signed-out').waitFor();
        assert(await page.locator('#record').isHidden());
        assert.equal(await page.locator('#name').textContent(),'');
        assert.equal(await page.locator('#summary-categories').textContent(),'');
        assert.equal(await page.locator('#height').textContent(),'');
      } else if (conflictingPages || scenario === 'contradictory-values') {
        await page.getByText('Recent results are incomplete.', {exact:false}).waitFor();
        const clinical = page.locator('.summary-category').filter({has:page.getByRole('heading',{name:'Laboratory results'})});
        await clinical.getByText('Incomplete results.', {exact:false}).waitFor();
        assert(await page.locator('#results').isHidden());
        assert.equal(await page.locator('#hdl').textContent(),'');
        assert.equal(await clinical.locator('li').count(),0);
        await page.getByRole('button',{name:'Create IPS preview'}).click();
        await page.locator('#ips-preview').waitFor();
        assert.match(await page.locator('#ips-warnings').textContent(),/Laboratory results omitted/);
      } else if (scenario === 'identical-pages') {
        await page.locator('#results').waitFor();
        assert.match(await page.locator('#hdl').textContent(),/56 mg\/dL/);
        const clinical = page.locator('.summary-category').filter({has:page.getByRole('heading',{name:'Laboratory results'})});
        await clinical.getByText('Glucose: 92 mg/dL', {exact:false}).waitFor();
        assert.equal(await clinical.locator('li').count(),1);
        assert.doesNotMatch(await clinical.innerText(),/Incomplete/);
        await page.getByRole('button',{name:'Create IPS preview'}).click();
        await page.locator('#ips-preview').waitFor();
        const preview = JSON.parse(await page.locator('#ips-preview').textContent());
        assert.equal(preview.entry.filter(entry=>entry.resource.id==='repeated-lab').length,1);
      } else if (scenario === 'wrong-recent') {
        await page.getByText('Recent results are incomplete.', {exact:false}).waitFor();
        assert(await page.locator('#results').isHidden());
        assert.equal(await page.locator('#name').textContent(),'Fictional Patient');
      } else if (scenario === 'launch') {
        const scopes = await page.evaluate(() => window.launchOptions.scope.split(' '));
        for (const scope of ['launch/patient','openid','fhirUser','Patient','Observation','Condition','AllergyIntolerance','MedicationRequest','Immunization']) {
          assert(scopes.includes(scope.includes('/') || !scope.match(/^[A-Z]/) ? scope : 'patient/'+scope+'.read'));
        }
        assert.equal(await page.evaluate(() => window.launchOptions.redirectUri), 'index.html');
      } else if (scenario === 'signed-out') {
        await page.locator('#signed-out').waitFor();
        assert.equal(await page.getByRole('link', {name:'Sign in'}).getAttribute('href'), './launch.html');
        assert.equal(await page.getByRole('link', {name:'Health check'}).getAttribute('href'), './health.html');
      } else {
        await page.locator('.summary-category').last().waitFor();
        await page.getByText('Loading…', {exact:true}).first().waitFor({state:'hidden'});
        if (scenario === 'week9-failure') await page.getByText('Recent results could not be loaded.', {exact:false}).waitFor();
        else await page.locator('#results').waitFor();
        assert.equal(await page.locator('#name').textContent(), 'Fictional Patient');
        assert.match(await page.locator('.identity-note').textContent(), /correct patient record/);
        if (scenario !== 'week9-failure') assert.match(await page.locator('#blood-pressure').textContent(), ['week9-empty','bp-ambiguous'].includes(scenario) ? /Not recorded/ : /120\/78 mmHg/);
        if (!['bp-ambiguous','week9-empty','week9-failure'].includes(scenario)) {
          for (const [id,value] of [['height','175 cm'],['hdl','56 mg/dL'],['ldl','99 mg/dL']]) assert((await page.locator('#'+id).textContent()).includes(value));
        }
        const summary = await page.locator('#summary-categories').innerText();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(await page.locator('#summary-categories img').count(), 0);
        const control = page.getByRole('button', {name:'Create IPS preview'});
        const status = page.locator('#ips-status');
        if (['failure','later-failure','wrong-reference','cap','foreign-next','total-mismatch','malformed-next','duplicate'].includes(scenario)) {
          await page.getByText('Preview unavailable. Retrieval failed', {exact:false}).waitFor();
          assert(await control.isDisabled());
          assert(await page.locator('#ips-preview').isHidden());
        }
        if (['success','empty','med-reference','med-contained','med-unresolved','optional-failed','optional-unresolved'].includes(scenario)) {
          await control.click();
          if (scenario === 'med-unresolved') {
            await page.getByText('Preview unavailable.', {exact:false}).waitFor();
            assert.match(await status.textContent(), /referenced medication could not be read/);
            assert(await page.locator('#ips-preview').isHidden());
          } else {
            await page.locator('#ips-preview').waitFor();
            const document = JSON.parse(await page.locator('#ips-preview').textContent());
            assert.equal(document.type,'document');
            assert.match(document.identifier.value,/^urn:uuid:/);
            assert(Number.isFinite(Date.parse(document.timestamp)));
            const [composition, patientEntry, authorEntry] = document.entry;
            const sections = composition.resource.section;
            assert.equal(composition.resource.resourceType,'Composition');
            assert.equal(composition.resource.subject.reference, patientEntry.fullUrl);
            assert.equal(composition.resource.author[0].reference, authorEntry.fullUrl);
            assert.equal(new Set(document.entry.map(entry=>entry.fullUrl)).size,document.entry.length);
            assert.deepEqual(sections.slice(0,3).map(section => section.code.coding[0].code),['11450-4','48765-2','10160-0']);
            assert(await page.evaluate(() => window.innerWidth >= window.document.documentElement.scrollWidth));
            assert(!requests.some(url => url.hostname !== 'fhir.test'));
            if (scenario === 'empty') {
              assert.equal(sections.length,3);
              assert(sections.every(section => section.emptyReason.coding[0].code === 'unavailable' && !section.entry));
            } else {
              assert.match(sections[0].text.div,/&lt;img/);
              assert(document.entry.filter(entry=>entry.resource.id==='shared-id').length===2);
            }
            if (scenario === 'optional-failed' || scenario === 'optional-unresolved') {
              assert.equal(sections.length,4);
              assert.match(await page.locator('#ips-warnings').textContent(), scenario === 'optional-failed' ? /Immunizations omitted/ : /Laboratory results omitted/);
            }
            if (scenario === 'med-reference' || scenario === 'med-contained') {
              const order = document.entry.find(entry=>entry.resource.resourceType==='MedicationRequest').resource;
              if (scenario === 'med-reference') assert(document.entry.some(entry=>entry.resource.resourceType==='Medication' && entry.fullUrl===order.medicationReference.reference));
              else assert.equal(order.medicationReference.reference, '#med-1');
            }
          }
        }
        if (['invalid-med-status','invalid-med-intent','entered-error','linked-lab','unsupported-lab'].includes(scenario)) {
          await control.click();
          if (scenario.startsWith('invalid-med-')) {
            await page.getByText('Preview unavailable.', {exact:false}).waitFor();
            assert.match(await page.locator('#ips-status').textContent(), /invalid.*FHIR R4/);
          } else {
            await page.locator('#ips-preview').waitFor();
            const preview = await page.locator('#ips-preview').textContent();
            if (scenario === 'entered-error') {
              assert.doesNotMatch(preview + summary,/Invalid diagnosis/);
              assert.match(preview + summary,/Historical diagnosis.*resolved/);
            }
            if (scenario === 'linked-lab') {
              assert.match(preview,/Linked member: Glucose: 45 mg\/dL/);
              assert.match(summary,/Linked member: Glucose: 45 mg\/dL/);
            }
            if (scenario === 'unsupported-lab') {
              assert.match(preview + summary,/Unsupported or unavailable result representation/);
              assert.doesNotMatch(summary,/Result not recorded/);
            }
          }
        }
        if (scenario === 'success') assert(await page.getByRole('button',{name:'Create health link'}).isDisabled());
        if (sandbox) {
          const share = page.getByRole('button',{name:'Create health link'});
          const confirm = page.getByRole('button',{name:'Confirm encrypted upload'});
          const status = page.locator('#share-status');
          if (['share-blocked','duplicate'].includes(scenario)) {
            await page.getByText('Preview unavailable. Retrieval failed', {exact:false}).waitFor();
            assert(await share.isDisabled());
            if (scenario === 'duplicate') assert.doesNotMatch(summary,/First result|Conflicting result/);
            assert.equal(hosting.length,0);
          } else {
            await control.click();
            await page.locator('#ips-preview').waitFor();
            const original = await page.locator('#ips-preview').textContent();
            await share.click();
            assert.match(await page.locator('#share-patient').textContent(), /Fictional Patient/);
            assert.match(await page.locator('#share-sections').textContent(), /Problems.*Allergies.*Medication orders/);
            if (scenario === 'share-disclosure') {
              assert.match(await page.locator('#share-warnings').textContent(), /identifiers/);
              assert.match(await page.locator('#share-warnings').textContent(), /Patient.telecom/);
              assert.doesNotMatch(original,/fictional@example.test/);
            }
            if (scenario === 'share-omission') assert.match(await page.locator('#share-warnings').textContent(), /Immunizations omitted/);
            assert.equal(hosting.length,0);
            await page.getByRole('button',{name:'Cancel',exact:true}).click();
            assert.equal(hosting.length,0);
            await share.click();
            // Two events in the same browser task test the JavaScript guard as well as disabled controls.
            await confirm.evaluate(button => { button.click(); button.click(); });
            if (scenario.endsWith('-fails')) {
              await page.getByText('Could not create the health link.', {exact:false}).waitFor();
              assert(await page.locator('#share-result').isHidden());
              if (scenario === 'share-create-fails') {
                assert.match(await status.textContent(),/No encrypted document was sent/);
                assert.deepEqual(hosting.map(call=>call.method), ['POST']);
              } else {
                assert.match(await status.textContent(),/deactivated/);
                assert.deepEqual(hosting.map(call=>call.method), ['POST','POST','DELETE']);
              }
            } else {
              await page.getByText('Health link ready. Scan the QR code', {exact:false}).waitFor();
              const url = await page.locator('#share-link').inputValue();
              const payload = JSON.parse(Buffer.from(new URL(url).hash.slice('#shlink:/'.length),'base64url').toString());
              assert.equal(payload.url, 'https://api.vaxx.link/api/shl/'+id);
              assert.equal(Buffer.from(payload.key,'base64url').length,32);
              assert.equal(payload.exp, JSON.parse(hosting[0].body).exp);
              assert(Math.abs(payload.exp - Math.floor(Date.now()/1000) - 3600) < 15);
              assert.equal(hosting.length,2);
              assert.deepEqual(Object.keys(JSON.parse(hosting[0].body)),['exp']);
              assert(!hosting[0].headers.authorization);
              assert.equal(hosting[1].headers.authorization,'Bearer '+managementToken);
              assert.equal(hosting[1].headers['content-type'],'application/fhir+json');
              for (const call of hosting) {
                const sent = JSON.stringify([call.url, call.body, call.headers]);
                for (const secret of [payload.key,'DO-NOT-SEND-SMART-TOKEN','Fictional Patient','Glucose','1980-02-02']) assert(!sent.includes(secret));
                assert(!call.headers.cookie && !call.headers.referer);
              }
              await page.addScriptTag({path:path.join(fixturesDir, 'jsqr.js')});
              assert.equal(await page.locator('#share-qr canvas').evaluate(canvas => {
                const {data,width,height} = canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
                return window.jsQR(data,width,height)?.data;
              }),url);
              assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
              const decrypted = await page.evaluate(async ({key,token}) => {
                const jose = await import('https://cdn.jsdelivr.net/npm/jose@5.10.0/+esm');
                const result = await jose.compactDecrypt(token,jose.base64url.decode(key));
                let wrongRejected = false;
                try { await jose.compactDecrypt(token, new Uint8Array(32)); } catch { wrongRejected = true; }
                return { json:new TextDecoder().decode(result.plaintext), header:result.protectedHeader, wrongRejected };
              },{key:payload.key,token:hosting[1].body});
              assert.equal(decrypted.json, original);
              assert.deepEqual(decrypted.header,{alg:'dir',enc:'A256GCM',cty:'application/fhir+json'});
              assert(decrypted.wrongRejected);
              if (scenario === 'share-success') {
                await share.click();
                await confirm.click();
                await page.getByText('Health link ready. Scan the QR code', {exact:false}).waitFor();
                const secondUrl = await page.locator('#share-link').inputValue();
                const second = JSON.parse(Buffer.from(new URL(secondUrl).hash.slice('#shlink:/'.length),'base64url').toString());
                assert.notEqual(second.key,payload.key);
                assert.equal(hosting.length,4);
              }
              if (scenario === 'share-expiration') {
                assert.match(await page.locator('#share-expiration').textContent(),/Requested expiration:/);
                await page.clock.fastForward(3601000);
                assert(await page.locator('#share-result').isHidden());
                assert.equal(await page.locator('#share-link').inputValue(),'');
                assert.match(await status.textContent(),/Host deactivation is unverified/);
              }
              if (scenario === 'share-session-change') {
                await page.evaluate(() => {
                  sessionStorage.setItem('SMART_KEY', JSON.stringify('different-state'));
                  document.dispatchEvent(new Event('visibilitychange'));
                });
                assert(await page.locator('#share-result').isHidden());
                assert(await page.locator('#ips-preview').isHidden());
                assert.equal(await page.locator('#share-link').inputValue(),'');
                assert.equal(await page.locator('#share-qr canvas').count(),0);
              }
            }
          }
        }
        if (scenario === 'success') {
          for (const value of ['Page 2','<img src=x onerror=alert(1)>','Fictional allergen','Medication orders','Example medication','Example vaccine','Glucose: 92 mg/dL']) assert(summary.includes(value),value);
          await page.evaluate(() => sessionStorage.setItem('test','data'));
          await page.getByRole('link', {name:'Sign out'}).click();
          assert.equal(await page.evaluate(() => sessionStorage.getItem('test')), null);
        }
        if (scenario.startsWith('week9-')) assert(summary.includes('Glucose: 92 mg/dL'));
        if (scenario === 'week9-empty') assert.match(await page.locator('#results-status').textContent(), /no matching observations/);
        if (scenario === 'empty') assert.equal(summary.match(/No records found/g).length, 5);
        if (scenario === 'failure') assert.match(summary,/Allergies\s+Could not load this section/);
        if (scenario === 'later-failure') assert.match(summary,/Incomplete results[\s\S]*<img src=x onerror=alert\(1\)>/);
        if (scenario === 'wrong-reference') {
          assert.match(summary,/Incomplete results[\s\S]*Verified reference/);
          assert.doesNotMatch(summary,/Different patient|Different server|Missing reference/);
        }
        if (scenario === 'cap') {
          assert.match(summary,/Incomplete results[\s\S]*Page 10/);
          assert.equal(requests.filter(url=>url.pathname.endsWith('/Condition')).length,10);
        }
        if (scenario === 'foreign-next') {
          assert.match(summary,/Incomplete results/);
          assert(!requests.some(url => url.hostname === 'elsewhere.test'));
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
      console.log('PASS',scenario);
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode=1; });
