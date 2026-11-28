const guidance = new Map([
  ['document-language', {
    rationale: 'A language declaration helps assistive technology choose how to pronounce page text.',
    verification: 'Rescan and confirm the HTML language declaration is present. Check that it matches the page language.',
  }],
  ['document-title', {
    rationale: 'A descriptive title helps readers identify the page in tabs, history, and bookmarks.',
    verification: 'Rescan and confirm the document head contains a nonempty title. Check that it describes the page.',
  }],
  ['meta-description', {
    rationale: 'A description gives search engines a page summary they may use when generating a result snippet.',
    verification: 'Rescan and confirm exactly one nonempty meta description remains.',
  }],
  ['canonical-declaration', {
    rationale: 'A canonical declaration signals which URL you prefer when several URLs contain similar content.',
    verification: 'Rescan and confirm a single nonempty canonical declaration. Check the destination separately.',
  }],
  ['json-ld-syntax', {
    rationale: 'Consumers need parseable JSON-LD before they can use the structured information it contains.',
    verification: 'Rescan and confirm each JSON-LD block parses with an object or array at the top level. Validate the vocabulary separately.',
  }],
  ['main-landmark', {
    rationale: 'A main landmark helps assistive technology users navigate to the primary content.',
    verification: 'Rescan and confirm one main region is declared. Verify its rendered accessibility in a browser.',
  }],
]);

function guidanceFor({ id, version, status }) {
  if (status !== 'fail' || version !== 1) return undefined;
  return guidance.get(id);
}

export function verificationStep(finding) {
  return guidanceFor(finding)?.verification;
}

export function findingRationale(finding) {
  return guidanceFor(finding)?.rationale;
}
