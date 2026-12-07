# SMART Patient App

A patient-facing SMART on FHIR app for GitHub Pages. The patient opens the app, signs in against the SMART Health IT R4 sandbox, and the app reads their Patient resource.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | App home and OAuth redirect target. Calls `FHIR.oauth2.ready()` and shows name, gender, birth date, and age. |
| `launch.html` | Patient standalone launch. Calls `FHIR.oauth2.authorize()`. |
| `health.html` | Static hosting smoke check. |
| `.nojekyll` | Serves the files as-is on GitHub Pages. |
| `README.md` | Publishing instructions and how to sign in. |

## Publish and verify

1. Put these files, including `.nojekyll`, at the root of a GitHub project repository and push them to `main`.
2. In **Settings → Pages → Build and deployment**, select **Deploy from a branch**, then **main** and **/(root)**. Save.
3. After deployment, open `launch.html`. The SMART sandbox asks you to sign in as a patient. After you approve access, the app opens `index.html` and shows that patient's name, gender, birth date, and age.

| Page | Default GitHub Pages URL |
| --- | --- |
| App, after sign-in | `https://<owner>.github.io/<repo>/` |
| Health check | `https://<owner>.github.io/<repo>/health.html` |
| Patient sign-in | `https://<owner>.github.io/<repo>/launch.html` |

These URLs assume a project site with the default domain. A repository named `<owner>.github.io` publishes at `https://<owner>.github.io/`, with the file paths directly under that root. [GitHub Pages setup](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

## Patient sign-in

`launch.html` starts a standalone launch at the [SMART Health IT R4 sandbox](https://launch.smarthealthit.org/). The scope is `launch/patient openid fhirUser patient/Patient.read`, so the sandbox asks which patient is signing in and the app can read that Patient resource. The sandbox sends the browser back to `index.html`, and `FHIR.oauth2.ready()` exchanges the authorization code for an access token. [HL7 SMART App Launch](https://hl7.org/fhir/smart-app-launch/app-launch.html)

## Educational IPS export and SMART Health Link

The preview targets FHIR R4 4.0.1 and the IPS STU2 2.0.0 Bundle and Composition profiles. Use fictional SMART Health IT sandbox records. Required Problems, Allergies and Medication orders searches must complete and pass the local integrity checks before a document can be shared. Immunizations and laboratory results can be omitted with an explanation. The app excludes entered-in-error records. A successful search with no eligible entries represents unavailable information in the export.

The export includes the verified patient's identity and demographics, identifiers when supplied, and the structured fields of the included clinical resources. This can include notes, extensions and their values, dosage details, and contained resources. The app removes the Patient's top-level contact details, address and photo, and removes specific nonessential contextual references. It reports removed fields and keeps the structured data and references needed by the document. Contact details or addresses nested inside retained fields can still appear. The confirmation lists additional data types detected in the assembled document. Inspect the local JSON preview before confirming.

The browser encrypts the IPS before upload. The demo host receives the ciphertext and a requested expiry, and the viewer link carries the decryption key. Treat the link and QR code as credentials. The app clears its display at the requested expiry or when the SMART session ends. Host enforcement and retention are unverified. Formal IPS validation and live sharing interoperability are pending.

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
