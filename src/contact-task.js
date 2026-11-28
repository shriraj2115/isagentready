import { parse } from 'parse5';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

const fixtureOrigin = 'https://fixture.invalid';

/** Static agent baseline for controlled fixtures. Never navigates. */
function locateLinks(html, labels, base = fixtureOrigin) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_DOCUMENT_BYTES) {
    throw new RangeError('Expected bounded HTML fixture');
  }
  const pending = [{ node: parse(html), anchor: null }];
  const candidates = new Set();
  while (pending.length) {
    const { node, anchor } = pending.pop();
    if (!node) {
      const label = anchor.text.trim().replace(/\s+/g, ' ').toLowerCase();
      if (labels.has(label) && anchor.href?.trim()) {
        const target = URL.parse(anchor.href, base);
        if (target?.origin === fixtureOrigin && !target.username && !target.password) {
          candidates.add(target.pathname + target.search);
        }
      }
      continue;
    }
    const attrs = node.attrs ?? [];
    if (attrs.some(({ name, value }) => name === 'hidden' ||
        (name === 'aria-hidden' && value.trim().toLowerCase() === 'true'))) continue;
    if (['script', 'style', 'template'].includes(node.tagName)) continue;
    if (node.nodeName === '#text' && anchor) anchor.text += node.value;
    if (node.tagName === 'a' && node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const link = { href: attrs.find(({ name }) => name === 'href')?.value, text: '' };
      pending.push({ node: null, anchor: link });
      for (const child of [...node.childNodes].reverse()) pending.push({ node: child, anchor: link });
      continue;
    }
    for (const child of [...(node.childNodes ?? [])].reverse()) pending.push({ node: child, anchor });
  }
  return [...candidates];
}

const contactLabels = new Set(['contact', 'contact us']);
const privacyLabels = new Set(['privacy policy', 'privacy notice']);

export function locateContactLink(html) {
  return locateLinks(html, contactLabels);
}

function verifyLinkTask(candidates, expectedPath) {
  if (!candidates.length) return 'missing';
  if (candidates.length > 1) return 'ambiguous';
  return candidates[0] === expectedPath ? 'success' : 'mismatch';
}

export function verifyContactTask(html, expectedPath) {
  return verifyLinkTask(locateContactLink(html), expectedPath);
}

export function verifyPrivacyTask(html, expectedPath) {
  return verifyLinkTask(locateLinks(html, privacyLabels), expectedPath);
}

export function locatePricingLinks(html, entryPath) {
  return locateLinks(html, new Set(['pricing', 'plans and pricing', 'view pricing']), new URL(entryPath, fixtureOrigin));
}
