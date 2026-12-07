// Educational FHIR R4 document builder targeting the published IPS STU2 profiles.
window.buildPatientSummaryDocument = async function (client, patient, categories, results, signal) {
  const profile = "http://hl7.org/fhir/uv/ips/StructureDefinition/";
  const version = "|2.0.0";
  const ids = "[A-Za-z0-9.-]{1,64}";
  const resourcePath = new RegExp("^([A-Z][A-Za-z]+)/(" + ids + ")(?:/_history/(" + ids + "))?$");
  const uuidUrl = /^urn:uuid:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const optionalContext = {
    Patient: ["generalPractitioner", "managingOrganization", "link", "address", "telecom", "contact", "photo"],
    Condition: ["encounter", "recorder", "asserter"],
    AllergyIntolerance: ["encounter", "recorder", "asserter"],
    MedicationRequest: ["encounter", "requester", "recorder"],
    Immunization: ["encounter", "location"],
    Observation: ["encounter"]
  };
  const statusValues = {
    MedicationRequest: ["active", "on-hold", "cancelled", "completed", "entered-in-error", "stopped", "draft", "unknown"],
    Immunization: ["completed", "entered-in-error", "not-done"],
    Observation: ["registered", "preliminary", "final", "amended", "corrected", "cancelled", "entered-in-error", "unknown"]
  };
  const observationValues = new Set(["valueQuantity", "valueCodeableConcept", "valueString", "valueBoolean",
    "valueInteger", "valueRange", "valueRatio", "valueSampledData", "valueTime", "valueDateTime", "valuePeriod"]);
  const orderIntents = ["proposal", "plan", "order", "original-order", "reflex-order", "filler-order", "instance-order", "option"];
  const warnings = [];
  const timestamp = new Date().toISOString();
  const server = new URL(client.state.serverUrl);
  server.pathname = server.pathname.replace(/\/+$/, "") + "/";
  server.search = "";
  server.hash = "";

  function sourceReference(reference) {
    if (typeof reference !== "string" || !reference) return null;
    const url = new URL(reference, server);
    if (url.origin !== server.origin || url.username || url.password || url.search || url.hash ||
        !url.pathname.startsWith(server.pathname)) return null;
    return resourcePath.exec(url.pathname.slice(server.pathname.length));
  }

  function makeEntry(resource) {
    return { fullUrl: "urn:uuid:" + crypto.randomUUID(), resource };
  }

  function copyEntry(source, omitted) {
    const resource = JSON.parse(JSON.stringify(source));
    // The document supplies its own narrative. The source profile declarations
    // may no longer apply after contextual references have been removed.
    for (const item of [resource, ...(resource.contained || [])]) {
      delete item.text;
      if (item.meta?.profile) {
        delete item.meta.profile;
        if (!Object.keys(item.meta).length) delete item.meta;
      }
    }
    for (const field of optionalContext[resource.resourceType] || []) {
      if (resource[field] !== undefined) {
        omitted.add(resource.resourceType + "." + field);
        delete resource[field];
      }
    }
    return makeEntry(resource);
  }

  function checkSource(resource, type) {
    const id = resource?.id;
    if (resource?.resourceType !== type || typeof id !== "string" || id === "." || id === ".." ||
        !resourcePath.test(type + "/" + id) || id.includes("/")) {
      throw new Error("A resource has an invalid type or ID.");
    }
  }

  function walkReferences(node, visit) {
    if (!node || typeof node !== "object") return;
    if ("reference" in node || (node.identifier && !Array.isArray(node.identifier) &&
        Object.keys(node).every(key => ["id", "extension", "type", "identifier", "display"].includes(key)))) {
      visit(node);
    }
    for (const child of Object.values(node)) walkReferences(child, visit);
  }

  function containedTarget(resource, reference) {
    return resource.contained?.find(item => "#" + item.id === reference);
  }

  function rewriteReferences(entry, entries) {
    walkReferences(entry.resource, ref => {
      if (typeof ref.reference !== "string") throw new Error("A reference has no resolvable resource URL.");
      if (ref.reference.startsWith("#")) {
        const target = containedTarget(entry.resource, ref.reference);
        if (target && matchesReferenceType(ref, target.resourceType)) return;
        throw new Error("A contained resource reference could not be resolved.");
      }
      const path = sourceReference(ref.reference);
      const target = path && entries.get(path[1] + "/" + path[2]);
      if (!target || !matchesReferenceType(ref, target.resource.resourceType) ||
          (path[3] && path[3] !== target.resource.meta?.versionId)) {
        throw new Error("A resource reference could not be resolved.");
      }
      ref.reference = target.fullUrl;
    });
  }

  function matchesReferenceType(ref, type) {
    return !ref.type || ref.type === type || ref.type === "http://hl7.org/fhir/StructureDefinition/" + type;
  }

  function checkClinicalContent(resource) {
    const allowedStatuses = statusValues[resource.resourceType];
    if (allowedStatuses && (!allowedStatuses.includes(resource.status) || resource.status === "entered-in-error")) {
      throw new Error("A resource has an invalid or excluded FHIR R4 status.");
    }
    switch (resource.resourceType) {
      case "Condition":
      case "AllergyIntolerance":
        if (resource.verificationStatus?.coding?.some(coding => coding?.code === "entered-in-error")) {
          throw new Error("A record marked entered in error cannot be included.");
        }
        if (!hasConcept(resource.code)) throw new Error("A clinical code or description is missing.");
        break;
      case "MedicationRequest":
        if (!orderIntents.includes(resource.intent)) throw new Error("A medication order has an invalid FHIR R4 intent.");
        if ((!hasConcept(resource.medicationCodeableConcept) && !resource.medicationReference?.reference) ||
            (resource.medicationCodeableConcept && resource.medicationReference)) {
          throw new Error("A medication order is missing a usable medication, status, or intent.");
        }
        break;
      case "Immunization":
        if (!resource.status || !hasConcept(resource.vaccineCode) ||
            !(resource.occurrenceDateTime || resource.occurrenceString)) {
          throw new Error("An immunization is missing status, vaccine, or occurrence information.");
        }
        break;
      case "Observation": {
        function hasValue(item) {
          const values = Object.keys(item).filter(key => /^value[A-Z]/.test(key));
          if (values.length > 1 || (values.length && item.dataAbsentReason)) {
            throw new Error("A laboratory result has contradictory FHIR value fields.");
          }
          const value = item[values[0]];
          if (values.length && (!observationValues.has(values[0]) || value == null || values[0] === "valueQuantity" && !Number.isFinite(value.value) ||
              values[0] === "valueBoolean" && typeof value !== "boolean" ||
              values[0] === "valueInteger" && !Number.isInteger(value) ||
              values[0] === "valueString" && typeof value !== "string")) {
            throw new Error("A laboratory result has an invalid FHIR value.");
          }
          return values.length > 0 || hasConcept(item.dataAbsentReason);
        }
        const performerTypes = ["Practitioner", "PractitionerRole", "Organization", "CareTeam", "Patient", "RelatedPerson"];
        const validPerformer = ref => {
          const reference = ref?.reference;
          if (reference === patientEntry.fullUrl) return true;
          const type = reference?.startsWith("#") ? containedTarget(resource, reference)?.resourceType
            : sourceReference(reference)?.[1];
          return performerTypes.includes(type);
        };
        const recordedValue = hasValue(resource);
        if (!resource.status || !hasConcept(resource.code) ||
            !Object.keys(resource).some(key => /^effective[A-Z]/.test(key) && resource[key]) ||
            !resource.performer?.length || !resource.performer.every(validPerformer) ||
            !(recordedValue || resource.hasMember?.length || resource.component?.length) ||
            resource.component?.some(component => !hasValue(component))) {
          throw new Error("A laboratory result is missing required details such as performer, effective time, or value.");
        }
        break;
      }
    }
  }

  function hasConcept(concept) {
    return !!(concept?.text?.trim() || concept?.coding?.some(coding => coding?.code));
  }

  function narrative(value) {
    const escape = text => String(text).replace(/[&<>"']/g, character =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]);
    const content = Array.isArray(value)
      ? "<ul>" + value.map(label => "<li>" + escape(label) + "</li>").join("") + "</ul>"
      : "<p>" + escape(value) + "</p>";
    return { status: "generated", div: '<div xmlns="http://www.w3.org/1999/xhtml">' + content + "</div>" };
  }

  const patientId = client.patient.id;
  checkSource(patient, "Patient");
  if (patient.id !== patientId || !patient.name?.some(name => name.text || name.family || name.given?.some(Boolean)) ||
      !patient.birthDate) {
    throw new Error("The authorized patient identity or required IPS demographics could not be verified.");
  }
  const patientOmissions = new Set();
  const patientEntry = copyEntry(patient, patientOmissions);
  const patientKey = "Patient/" + patientId;
  rewriteReferences(patientEntry, new Map([[patientKey, patientEntry]]));
  const author = makeEntry({
    resourceType: "Device",
    status: "active",
    deviceName: [{ name: "SMART Patient App (educational document generator)", type: "user-friendly-name" }]
  });
  const entries = [patientEntry, author];
  const documentSections = [];
  const medicationReads = new Map();

  async function resolveMedication(entry, sectionEntries, omitted) {
    const reference = entry.resource.medicationReference?.reference;
    if (!reference) return;
    if (reference.startsWith("#")) {
      const medication = containedTarget(entry.resource, reference);
      checkSource(medication, "Medication");
      if (!hasConcept(medication.code)) throw new Error("A contained medication has no code or description.");
      return;
    }
    const path = sourceReference(reference);
    if (path?.[1] !== "Medication") throw new Error("A medication reference is outside the authorized FHIR endpoint or has an invalid type.");
    const key = "Medication/" + path[2];
    const requestPath = path[0];
    if (!medicationReads.has(requestPath)) {
      medicationReads.set(requestPath, client.request({ url: new URL(requestPath, server).href, signal, redirect: "error" }, { pageLimit: 1 }));
    }
    let medication;
    try {
      medication = await medicationReads.get(requestPath);
    } catch {
      throw new Error("A referenced medication could not be read with the existing SMART authorization.");
    }
    checkSource(medication, "Medication");
    if (medication.id !== path[2] || !hasConcept(medication.code) ||
        (path[3] && path[3] !== medication.meta?.versionId)) {
      throw new Error("A referenced medication did not match the requested record.");
    }
    const existing = sectionEntries.get(key);
    const candidate = copyEntry(medication, omitted);
    if (existing && JSON.stringify(existing.resource) !== JSON.stringify(candidate.resource)) {
      throw new Error("Conflicting versions of a referenced medication were returned.");
    }
    if (!existing) sectionEntries.set(key, candidate);
  }

  // A failed or incomplete required search is never represented as an empty section.
  for (const [index, category] of categories.entries()) {
    if (category.required && (!results[index] || results[index].incomplete)) {
      throw new Error(category.title + ": retrieval failed or was incomplete. Reload and verify the section before creating a document.");
    }
  }

  for (const [index, category] of categories.entries()) {
    const result = results[index];
    const required = category.required;
    const title = category.title;
    try {
      if (!result || result.incomplete) throw new Error("Retrieval failed or was incomplete.");
      if (!required && !result.resources.length) {
        warnings.push(title + " omitted: no records were returned.");
        continue;
      }
      const sectionEntries = new Map([[patientKey, patientEntry]]);
      const primary = new Map();
      const omitted = new Set();
      for (const source of result.resources) {
        checkSource(source, category.type);
        const ref = sourceReference(source[category.patientField]?.reference);
        if (ref?.[1] !== "Patient" || ref[2] !== patientId) {
          throw new Error("A resource does not refer to the authorized patient.");
        }
        checkClinicalContent(source);
        const key = source.resourceType + "/" + source.id;
        if (primary.has(key)) {
          if (JSON.stringify(primary.get(key).source) !== JSON.stringify(source)) {
            throw new Error("Conflicting records share the same resource type and ID.");
          }
          continue;
        }
        const entry = copyEntry(source, omitted);
        primary.set(key, { source, entry });
        sectionEntries.set(key, entry);
      }
      if (category.type === "MedicationRequest") {
        for (const { entry } of primary.values()) await resolveMedication(entry, sectionEntries, omitted);
      }
      for (const [key, entry] of sectionEntries) {
        if (key !== patientKey) rewriteReferences(entry, sectionEntries);
      }
      const section = {
        title,
        code: { coding: [{ system: "http://loinc.org", code: category.ipsCode }] },
        text: narrative(primary.size ? [...primary.values()].map(({ source, entry }) => {
          if (source.resourceType === "MedicationRequest" && source.medicationReference &&
              !source.medicationCodeableConcept) {
            const ref = entry.resource.medicationReference.reference;
            const medication = ref.startsWith("#") ? containedTarget(entry.resource, ref)
              : [...sectionEntries.values()].find(candidate => candidate.fullUrl === ref)?.resource;
            const name = medication?.code?.text || medication?.code?.coding?.find(coding => coding.code);
            return [typeof name === "string" ? name : name?.display || name?.code, source.status, source.intent].filter(Boolean).join(" · ");
          }
          if (source.resourceType === "Observation") {
            const labels = (entry.resource.hasMember || []).map(member => {
              const target = member.reference.startsWith("#") ? containedTarget(entry.resource, member.reference)
                : [...sectionEntries.values()].find(candidate => candidate.fullUrl === member.reference)?.resource;
              if (!target || target.resourceType !== "Observation") {
                return "Linked member: representation not shown in this summary";
              }
              checkClinicalContent(target);
              if (target.subject?.reference !== patientEntry.fullUrl) {
                throw new Error("A linked laboratory observation has no verified patient reference.");
              }
              return "Linked member: " + category.label(target);
            });
            return category.label(source, labels);
          }
          return category.label(source);
        }) : "The sandbox returned no records for this section. Clinical status is unknown.")
      };
      if (primary.size) {
        section.entry = [...primary.values()].map(({ entry }) => ({ reference: entry.fullUrl }));
      } else {
        section.emptyReason = {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "unavailable" }],
          text: "No records returned by the sandbox"
        };
      }
      sectionEntries.delete(patientKey);
      entries.push(...sectionEntries.values());
      documentSections.push(section);
      if (omitted.size) warnings.push(title + ": contextual fields omitted (" + [...omitted].join(", ") + ").");
    } catch (error) {
      if (required) throw new Error(title + ": " + error.message);
      warnings.push(title + " omitted: " + error.message);
    }
  }

  if (patientOmissions.size) warnings.push("Patient: contextual fields omitted (" + [...patientOmissions].join(", ") + ").");
  const identifier = { system: "urn:ietf:rfc:3986", value: "urn:uuid:" + crypto.randomUUID() };
  const name = patient.name.find(item => item.use === "official" && (item.text || item.family || item.given?.some(Boolean))) ||
    patient.name.find(item => item.text || item.family || item.given?.some(Boolean));
  const displayName = name.text || [...(name.given || []), name.family].filter(Boolean).join(" ");
  const composition = makeEntry({
    resourceType: "Composition",
    meta: { profile: [profile + "Composition-uv-ips" + version] },
    status: "preliminary",
    identifier,
    type: { coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }] },
    subject: { reference: patientEntry.fullUrl },
    date: timestamp,
    author: [{ reference: author.fullUrl }],
    title: "International Patient Summary",
    text: narrative(["Educational summary generated from the authorized sandbox record.",
      "Patient: " + displayName + " · Birth date: " + patient.birthDate,
      "Sections: " + documentSections.map(section => section.title).join(", ") + ".", ...warnings]),
    section: documentSections
  });
  const bundle = {
    resourceType: "Bundle",
    meta: { profile: [profile + "Bundle-uv-ips" + version] },
    identifier,
    type: "document",
    timestamp,
    entry: [composition, ...entries]
  };

  // Check the assembled graph before exposing any JSON.
  const targets = new Set(bundle.entry.map(entry => entry.fullUrl));
  if (targets.size !== bundle.entry.length || ![...targets].every(url => uuidUrl.test(url))) {
    throw new Error("Document entry URLs are invalid or duplicated.");
  }
  for (const { resource } of bundle.entry) {
    const contained = resource.contained || [];
    if (contained.some(item => !item.id) || new Set(contained.map(item => item.id)).size !== contained.length) {
      throw new Error("Contained resource IDs are missing or duplicated.");
    }
    walkReferences(resource, ref => {
      if (!targets.has(ref.reference) && !containedTarget(resource, ref.reference)) {
        throw new Error("The assembled document contains an unresolved resource reference.");
      }
    });
  }
  const fields = new Map([
    ["identifier", "identifiers"], ["note", "clinical notes"], ["extension", "extensions"],
    ["modifierExtension", "modifier extensions"], ["contact", "contact information"],
    ["telecom", "contact information"], ["address", "addresses"], ["contained", "contained resources"]
  ]);
  const included = new Set();
  function describe(node) {
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node)) {
      if (fields.has(key) && value != null && (!Array.isArray(value) || value.length)) included.add(fields.get(key));
      describe(value);
    }
  }
  describe(bundle);
  const disclosure = "Includes patient demographics, structured clinical details, and " +
    [...included].sort().join(", ") + ". The local preview shows the exact document.";
  return { bundle, warnings, disclosure };
};
