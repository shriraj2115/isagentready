const verificationSteps = new Map([
  ['document-language', 'Rescan and confirm the HTML language declaration is present. Check that it matches the page language.'],
  ['document-title', 'Rescan and confirm the document head contains a nonempty title. Check that it describes the page.'],
  ['meta-description', 'Rescan and confirm exactly one nonempty meta description remains.'],
  ['canonical-declaration', 'Rescan and confirm a single nonempty canonical declaration. Check the destination separately.'],
  ['json-ld-syntax', 'Rescan and confirm each JSON-LD block parses with an object or array at the top level. Validate the vocabulary separately.'],
  ['main-landmark', 'Rescan and confirm one main region is declared. Verify its rendered accessibility in a browser.'],
]);

export function verificationStep({ id, version, status }) {
  if (status !== 'fail' || version !== 1) return undefined;
  return verificationSteps.get(id);
}
