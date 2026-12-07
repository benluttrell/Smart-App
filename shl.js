// HL7 SMART Health Cards and Links 1.0.0, manifest-based sharing.
window.createSandboxHealthLink = async function (documentJson, signal, checkSession, setStatus) {
  const endpoint = "https://api.vaxx.link/api/shl";
  const viewer = "https://viewer.tcpdev.org/shlink.html#";
  const options = { credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer" };
  const requestSignal = () => AbortSignal.any([signal, AbortSignal.timeout(20000)]);
  const contentType = "application/fhir+json";
  const safeToken = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;

  setStatus("Encrypting and checking the document in this browser…");
  const { CompactEncrypt, compactDecrypt, base64url } = await import("https://cdn.jsdelivr.net/npm/jose@5.10.0/+esm");
  const key = crypto.getRandomValues(new Uint8Array(32));
  const encodedKey = base64url.encode(key);
  let encrypted;
  try {
    encrypted = await new CompactEncrypt(new TextEncoder().encode(documentJson))
      .setProtectedHeader({ alg: "dir", enc: "A256GCM", cty: contentType })
      .encrypt(key);
    const verified = await compactDecrypt(encrypted, key, {
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"]
    });
    if (verified.protectedHeader.cty !== contentType || new TextDecoder().decode(verified.plaintext) !== documentJson) {
      throw new Error("The encryption check failed. The document was not uploaded.");
    }
  } finally {
    key.fill(0);
  }

  checkSession();
  const exp = Math.floor(Date.now() / 1000) + 60 * 60;
  setStatus("Requesting a temporary link from the demo host…");
  let created;
  try {
    const response = await fetch(endpoint, {
      ...options, signal: requestSignal(), method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exp })
    });
    if (!response.ok) throw new Error();
    created = await response.json();
    if (typeof created?.id !== "string" || !safeToken.test(created.id) ||
        typeof created.managementToken !== "string" || !safeToken.test(created.managementToken)) throw new Error();
  } catch {
    throw new Error("The demo host could not create a health link. No encrypted document was sent.");
  }

  const manifest = endpoint + "/" + created.id;
  const authorization = "Bearer " + created.managementToken;
  try {
    checkSession();
    setStatus("Uploading the encrypted document…");
    const response = await fetch(manifest + "/file", {
      ...options, signal: requestSignal(), method: "POST",
      headers: { "Content-Type": contentType, Authorization: authorization },
      body: encrypted
    });
    if (!response.ok) throw new Error();
  } catch {
    // The documented DELETE route deactivates the link. It does not erase stored files.
    let deactivated = false;
    if (!signal.aborted) {
      try {
        const response = await fetch(manifest, {
          ...options, method: "DELETE", headers: { Authorization: authorization },
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)])
        });
        deactivated = response.ok;
      } catch {
        // The user message below distinguishes confirmed deactivation from an uncertain result.
      }
    }
    throw new Error("The encrypted upload could not be confirmed. " +
      (deactivated ? "The demo host deactivated the link." : "The demo host did not confirm deactivation."));
  }

  checkSession();
  const payload = { url: manifest, key: encodedKey, exp, label: "Educational International Patient Summary" };
  return { url: viewer + "shlink:/" + base64url.encode(JSON.stringify(payload)), exp };
};
