# CarePath

**Helping patients navigate their healthcare journey.**

CarePath gives patients one place to review available health information and prepare a shareable summary. Ben Luttrell created it for **HL7 Break the Code, Fall 2026**. It is an educational prototype for synthetic patient data in the SMART Health IT sandbox.

[Launch CarePath](https://benluttrell.github.io/Smart-App/launch.html) · [Source repository](https://github.com/benluttrell/Smart-App)

## ✨ Highlights

- Sign in as a fictional patient through a patient-directed SMART on FHIR launch.
- Check the patient’s demographics and review recent height, blood pressure, HDL, and LDL measurements when available.
- Browse problems, allergies, medication orders, immunizations, and available laboratory results.
- Assemble an International Patient Summary (IPS) and inspect its JSON locally before sharing.
- Confirm an encrypted upload and share the summary through a SMART Health Link or QR code.

## 🧭 Overview

CarePath supports patient education by giving people a readable view of the measurements and clinical information in their sandbox record. Reviewing what is available and where information is missing can help patients become more aware of their health information, prepare questions for appointments, and take a more active role in their care. Patients can decide whether to prepare and share an IPS to bring that information to their next care conversation.

## 🚀 Launch CarePath

| Setting | Value |
| --- | --- |
| First URL to open | [CarePath launch page](https://benluttrell.github.io/Smart-App/launch.html) |
| Sandbox | [SMART Health IT R4 sandbox](https://launch.smarthealthit.org/) |
| Launch mode | Patient standalone, sandbox launch type `3` |
| Public settings | Client ID `my_web_app`, an issuer constructed in `launch.html`, and the GitHub Pages `index.html` callback |
| Manual launcher setup | The default launch page supplies the settings and starts the redirect automatically. |

1. Open the CarePath launch page.
2. Follow the automatic redirect to the SMART Health IT R4 sandbox.
3. Select a fictional patient and sign in through the sandbox.
4. Review the requested permissions and approve access when prompted.
5. Let the sandbox send the browser back to CarePath.
6. Look for **My record** and **Patient information** with the selected patient’s name, gender, birth date, and age where available.
7. Verify the demographics, then review **Recent results** and **Patient Summary**. Look for notices about missing data or searches that did not finish.
8. Select **Create IPS preview**. Inspect the JSON and any omissions. Select **Create health link**, review the patient, sections, and data types, then choose **Confirm encrypted upload** only if you intend to share the synthetic summary.
9. As a recipient, open the viewer URL or scan the QR code on another device. Check that the viewer shows the expected fictional patient’s summary.
10. In CarePath, choose **Sign out** to clear the local record, preview, and share controls. An already-issued link can remain usable subject to the demo host’s behavior.

**Troubleshooting.** Restart at `launch.html` if the record page opens without a session. If a search fails or reports incomplete results, try a fresh sign-in and check what access the sandbox grants. Read the preview or sharing status for a blocked section, a missing referenced resource, or an upload error.

Ben Luttrell reported successfully verifying the deployed launch on December 19, 2026. He signed in to the sandbox as a fictional patient, authorized CarePath, verified the patient’s identity, and reviewed retrieved clinical data. He generated an IPS preview, confirmed the encrypted upload, and generated a QR code. The recipient viewer showed the correct fictional patient on a phone. After sign-out, CarePath returned to its initial sign-in screen, with no patient information, IPS preview, or sharing controls visible.

## Requirement 1 — Working app and clear purpose

CarePath is for patients who want to check their own information, prepare for appointments, and bring a summary to another care encounter. The instructor-provided starter progression connected patient sign-in to a basic Patient view. Week 9 added selected observations, a responsive record layout, and guidance to verify the patient’s identity. Week 10 added clinical sections, IPS preview, encrypted sharing, and checks that protect the integrity of what the patient sees and shares. The long-term features listed below are proposals. [SMART sandbox starter connection](https://github.com/benluttrell/Smart-App/commit/e7af5e1) · [Week 9 observations and record UI](https://github.com/benluttrell/Smart-App/pull/1) · [Patient verification guidance](https://github.com/benluttrell/Smart-App/pull/2) · [Week 10 implementation](https://github.com/benluttrell/Smart-App/pull/3)

## Requirement 2 — FHIR retrieval and use

CarePath is read-only with respect to FHIR patient records. It retrieves records through authorized FHIR reads. The encrypted IPS upload goes to a separate demonstration hosting service. These FHIR requests are relative to the authorized SMART Health IT R4 FHIR base. The SDK supplies the authorized patient context through `client.patient.id`. CarePath verifies that the Patient response matches this ID before displaying clinical data.

| FHIR resource | Actual request or request pattern | How CarePath uses the returned data |
| --- | --- | --- |
| Patient | `GET Patient/{patientId}` via `client.patient.read()` | Displays demographics and supplies the IPS patient subject. |
| Observation | `GET Observation?patient={id}&_count=20&code={LOINC tokens}` | Displays selected height, blood pressure, HDL, and LDL measurements in **Recent results**. |
| Observation | `GET Observation?patient={id}&_count=20&category=http://terminology.hl7.org/CodeSystem/observation-category\|laboratory` | Displays laboratory findings and supplies eligible observations for the optional IPS results section. |
| Condition | `GET Condition?patient={id}&_count=20` | Displays problems and supplies the required IPS problems section. |
| AllergyIntolerance | `GET AllergyIntolerance?patient={id}&_count=20` | Displays allergies and intolerances and supplies the required IPS allergies section. |
| MedicationRequest | `GET MedicationRequest?patient={id}&_count=20` | Displays medication orders with status and intent and supplies the required IPS medication section. |
| Immunization | `GET Immunization?patient={id}&_count=20` | Displays immunizations and supplies the optional IPS immunizations section. |
| Medication | Conditional `GET Medication/{id}` or `GET Medication/{id}/_history/{version}` | Resolves an eligible same-server medication reference during IPS assembly using existing SMART authorization. A contained medication can be resolved locally. |

In [index.html](index.html), `loadRecord()` restores the SMART session and validates the Patient response. `readSummaryCategory()` reads matching entries from FHIR search Bundles and uses `matchesPatient()` to verify the patient's reference. Conditions, medication orders, and observations use `subject`, while allergies and immunizations use `patient`. The reader requests 20 entries per page and follows at most 10 pages per search. It checks that next links stay within the authorized FHIR endpoint and flags loops, truncation, and contradictory totals.

Height, blood pressure, HDL, and LDL selection uses LOINC codes. `latest()` chooses the most recent applicable observation using `effectiveDateTime` or `issued`. `showBloodPressure()` prefers a panel with both numeric components and can fall back to an unambiguous separate systolic and diastolic pair with the same measurement timestamp and encounter reference, where supplied. The IPS uses the separate laboratory search for its results section. [index.html](index.html)

In [ips.js](ips.js), `buildPatientSummaryDocument()` builds a R4 document Bundle with a Composition first, a Patient subject, and section narratives. It assigns document-local references, resolves eligible medication references through `resolveMedication()`, and verifies that the assembled references can be resolved. A required search must complete before an IPS can be prepared for sharing.

## Requirement 3 — SMART workflow and settings

| Mandatory component | CarePath implementation |
| --- | --- |
| 1. Launch type | Patient standalone. The simulator configuration array in `launch.html` starts with launch type `3`. |
| 2. FHIR base (`iss`) and discovery | The app serializes the simulator options as JSON, Base64url-encodes them, and inserts them into `https://launch.smarthealthit.org/v/r4/sim/{options}/fhir`. The SDK can use an explicit `iss` query parameter. It discovers the authorization and token endpoints through `{iss}/.well-known/smart-configuration` and can fall back to the FHIR CapabilityStatement’s OAuth URI extensions. |
| 3. Client ID | `my_web_app`, a public identifier for the sandbox client. |
| 4. Scopes | The application requests the patient context, OpenID identity, and patient read scopes listed below. |
| 5. Redirect URI | `launch.html` supplies relative `index.html`. The SDK resolves it to [the deployed callback](https://benluttrell.github.io/Smart-App/index.html). |
| 6. Start authorization | `launch.html` calls `FHIR.oauth2.authorize()` with issuer, client ID, scopes, and redirect URI. |
| 7. Complete authorization | `loadRecord()` in `index.html` calls `FHIR.oauth2.ready()` before requesting the patient record. |

| Requested scope | Purpose |
| --- | --- |
| `launch/patient` | Request patient context for the standalone launch. |
| `openid` | Request OpenID Connect authentication. |
| `fhirUser` | Request the FHIR identity of the authenticated user. Patient context separately identifies the record. |
| `patient/Patient.read` | Read the authorized patient's demographics. |
| `patient/Observation.read` | Read recent measurements and laboratory findings. |
| `patient/Condition.read` | Read problems. |
| `patient/AllergyIntolerance.read` | Read allergies and intolerances. |
| `patient/MedicationRequest.read` | Read medication orders. A referenced Medication read depends on the sandbox granting access. |
| `patient/Immunization.read` | Read immunizations. |

The app uses [SMART fhirclient 3.0.1](https://www.npmjs.com/package/fhirclient/v/3.0.1). The app supplies configuration and handles the clinical interface. The SDK discovers endpoints, sends the browser to authorization, and handles the callback. It uses the returned OAuth `state` to recover the stored launch context, exchanges the authorization code at the token endpoint, and attaches the access token to authorized FHIR requests. With this configuration, the SDK uses S256 PKCE when the server advertises it, sending a challenge at authorization and the corresponding verifier during the exchange. The December 19 verification did not establish which scopes the sandbox granted or whether it advertised S256.

The client ID identifies the application. A client secret authenticates a confidential client, while an access token authorizes API access for a session. CarePath is a public client because browser-delivered code cannot keep a client secret confidential. The redirect URI must match the callback accepted by the authorization server so the server can return the authorization response to the intended application. Requested scopes describe the access CarePath asks for. Granted scopes and server policy determine which reads succeed. [Launch configuration](launch.html) · [SMART App Launch](https://hl7.org/fhir/smart-app-launch/)

## Requirement 4 — Accurate and understandable information

- **Patient identity.** CarePath checks the returned Patient ID before rendering and asks the patient to verify the displayed information. Clinical searches also check each resource’s patient reference.
- **Missing and incomplete information.** A missing measurement, empty verified search, and a failed or incomplete search have different displays. Blood pressure needs a usable panel or pair. If a required IPS search finishes with no eligible entries, the export records information as unavailable. Unavailable allergy information does not establish that the patient has no allergies.
- **Clinical status and conflicts.** Entered-in-error records are excluded. Relevant result, verification, clinical, or order statuses are shown where available. Identical copies of a logical resource are deduplicated. Conflicting copies are excluded and the search is marked incomplete. Observations reporting both a value and an absence reason are excluded. Unsupported value representations are identified in the display.
- **Coverage and export.** Recent results are hidden when their search cannot be verified. Patient Summary can display verified entries from an incomplete search with a notice. Incomplete required data blocks IPS creation. Optional sections can be omitted, and the preview explains omissions. The search bounds and supported fields limit what the app can present.
- **Observed LDL discrepancy.** The student previously observed a discrepancy between the dedicated LDL display and the broader laboratory section. The code uses separate LOINC-filtered and laboratory-category searches. The cause of the observed discrepancy remains unresolved.

- **Observed laboratory omission.** In the December 19 verification, laboratory results were absent from the shared IPS, consistent with the preview notice “Laboratory results omitted: A laboratory result is missing required details such as performer, effective time, or value.” The exact missing field and affected observation remain unidentified. **Recent results** is a separate on-screen display. The IPS has no dedicated section for those measurements, and its optional results section is populated from the laboratory search.

## Requirement 5 — Responsible development

Use synthetic sandbox records only. Sign in on the sandbox page and keep passwords, tokens, and generated share links out of GitHub and submission materials. The browser app uses a public client ID and session storage for SMART state. Sign-out clears local session storage and the record display. Session invalidation clears patient data and sharing controls, and in-flight requests cannot restore them after the session ends.

The IPS may retain patient identity and demographics, identifiers, structured clinical fields, dosage information, notes, extensions and their values, and contained resources. The builder removes top-level patient contact details, address, and photo and certain contextual references. Nested contact or address information can remain. CarePath shows detected additional data types before upload. Review the exact JSON in the local preview.

Encryption runs in the browser. The upload uses the demo host’s management token, and the SMART access token stays with the FHIR client. The viewer link and QR encode the decryption key, so treat both like credentials. Share only with the intended recipient. CarePath requests a one-hour expiry and clears its local display at the requested time. Host enforcement, data retention, and physical deletion remain unverified. Signing out does not revoke a previously created link.

The preview targets FHIR R4 4.0.1 and IPS STU2 2.0.0 Bundle and Composition profiles. Local integrity checks cover selected fields and references. Formal profile conformance, production security, and broad interoperability remain unverified. CarePath is an educational prototype for sandbox use.

## Requirement 6 — Kill the Clipboard feature

| Step | Implemented workflow |
| --- | --- |
| **Retrieve** | Use the authorized SMART patient context to retrieve and verify patient and clinical resources from the R4 sandbox. |
| **Assemble** | Build the document Bundle with required problems, allergies, and medication sections, and eligible immunization and laboratory sections. Review the local preview, disclosures, and omissions. |
| **Encrypt** | After confirmation, generate a fresh 256-bit key with browser cryptography. `jose@5.10.0` creates compact JWE using direct encryption with A256GCM and verifies a local round trip before upload. |
| **Upload** | `createSandboxHealthLink()` requests a link ID and management token from the demonstration hosting service at `https://api.vaxx.link/api/shl`, then sends ciphertext with that token. The upload excludes the decryption key, plaintext summary, and SMART access token. |
| **Share** | The app encodes the manifest URL, decryption key, and requested expiry in a SMART Health Link 1.0.0 payload. It puts the payload in a URL fragment for the recipient viewer at `https://viewer.tcpdev.org/shlink.html` and generates a QR code with `qrcodejs@1.0.0`. The receiving viewer can fetch the hosted encrypted summary, decrypt it locally with the link key, and present the summary. |

Reusing demographic and clinical information could reduce repeated questions or manual entry during intake. This demonstrates the goal of CMS’s Kill the Clipboard initiative in the sandbox. Production EHR integration and elimination of manual intake have not been established. Ben Luttrell reported opening a generated summary on a phone during a cross-device demonstration. Broader live interoperability remains unverified. [Sharing implementation](shl.js) · [SMART Health Links specification](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html)

## Future development

The long-term vision is a centralized, patient-directed healthcare navigation tool. Potential additions include appointment checklists, electronic paperwork and signatures, and tracking outstanding lab tests, imaging, and diagnostic procedures. Future work could also include provider-directed care plan management, prescription pickup instructions and medication schedules, access to referrals and provider-issued orders, and expanded patient-directed sharing.

## Repository structure

| File | Purpose |
| --- | --- |
| [launch.html](launch.html) | Starts the patient standalone SMART launch. |
| [index.html](index.html) | Handles the OAuth callback, record views, IPS preview, and sharing confirmation. |
| [ips.js](ips.js) | Builds the FHIR document and checks selected fields and references. |
| [shl.js](shl.js) | Encrypts the document, uploads ciphertext, and builds the viewer URL. |
| [health.html](health.html) | Static hosting smoke check. |
| [.nojekyll](.nojekyll) | Serves the project files as-is on GitHub Pages. |
| [prompts/observations-and-ui.md](prompts/observations-and-ui.md) | Week 9 exercise prompt. |
| [tests/week10.cjs](tests/week10.cjs) | Synthetic Chromium regression suite, including simulated sharing. |
| [README.md](README.md) | Project overview, launch, credential, and testing documentation. |

## Testing and validation

- **Synthetic browser testing.** The Week 10 PR records 40 passing Chromium scenarios using synthetic FHIR responses and simulated hosting, including patient checks, pagination, clinical integrity, session handling, and sharing. [PR #3 verification](https://github.com/benluttrell/Smart-App/pull/3)
- **Live sandbox demonstrations.** The December 19, 2026 student-reported verification covered the deployed launch, authorization, patient identity, clinical reads, IPS preview, encrypted upload, QR code, recipient access on a phone, and the visible return to sign-in after sign-out. The observed laboratory omission is documented under Requirement 4. This demonstration is separate from the synthetic suite.
- **Formal profile validation.** Local structural checks do not establish FHIR IPS conformance. Formal validation remains outstanding.
- **Production security and interoperability.** Security review, real EHR integration, recipient interoperability, and demo-host retention and expiry enforcement remain unverified.

## Automated regression tests

The static application has no build step. The browser suite needs Node.js, Playwright, Chromium, and pinned browser-library fixtures. The suite intercepts browser requests and serves synthetic records and hosting responses. It performs no real uploads.

From the repository root, on a machine with dependency download access:

```sh
test_dir=$(mktemp -d)
npm install --prefix "$test_dir" playwright@1.62.1
"$test_dir/node_modules/.bin/playwright" install chromium
mkdir "$test_dir/fixtures"
curl -fsSL https://cdn.jsdelivr.net/npm/fhirclient@3.0.1/bundle/fhir-client.js -o "$test_dir/fixtures/app-fhir-client.js"
curl -fsSL https://cdn.jsdelivr.net/npm/jose@5.10.0/+esm -o "$test_dir/fixtures/jose.mjs"
curl -fsSL https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js -o "$test_dir/fixtures/qrcode.js"
curl -fsSL https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js -o "$test_dir/fixtures/jsqr.js"
FHIR_TEST_FIXTURES="$test_dir/fixtures" NODE_PATH="$test_dir/node_modules" node tests/week10.cjs
```

Set `CHROMIUM_PATH` to use an existing Chromium executable.

## Author and acknowledgments

Ben Luttrell created CarePath as a Fall 2026 HL7 Break the Code participant. He defined the application vision, guided development, reviewed functionality, tested the live sandbox application, and learned the underlying interoperability concepts. ChatGPT and Codex assisted with technical planning, implementation, debugging, testing, and documentation.

Thanks to HL7 for the educational materials, the instructor for the starter application, and the maintainers of SMART fhirclient, jose, qrcodejs, Playwright, and jsQR.

## References and feedback

- [SMART Health IT sandbox](https://launch.smarthealthit.org/)
- [HL7 FHIR R4](https://hl7.org/fhir/R4/)
- [SMART App Launch](https://hl7.org/fhir/smart-app-launch/)
- [International Patient Summary STU2](https://hl7.org/fhir/uv/ips/STU2/)
- [SMART Health Links specification](https://hl7.org/fhir/uv/smart-health-cards-and-links/links-specification.html)
- [Centers for Medicare & Medicaid Services](https://www.cms.gov/)

For feedback on a specific change, comment on the relevant pull request. [Repository pull requests](https://github.com/benluttrell/Smart-App/pulls)
