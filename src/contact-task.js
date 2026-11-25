import { parse } from 'parse5';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

const fixtureOrigin = 'https://fixture.invalid';

/** Static agent baseline for controlled fixtures. Never navigates. */
export function locateContactLink(html) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_DOCUMENT_BYTES) {
    throw new RangeError('Expected bounded HTML fixture');
  }
  const pending = [{ node: parse(html), anchor: null }];
  const candidates = new Set();
  while (pending.length) {
    const { node, anchor } = pending.pop();
    if (!node) {
      const label = anchor.text.trim().replace(/\s+/g, ' ').toLowerCase();
      if ((label === 'contact' || label === 'contact us') && anchor.href?.trim()) {
        const target = URL.parse(anchor.href, fixtureOrigin);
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

export function verifyContactTask(html, expectedPath) {
  const candidates = locateContactLink(html);
  if (!candidates.length) return 'missing';
  if (candidates.length > 1) return 'ambiguous';
  return candidates[0] === expectedPath ? 'success' : 'mismatch';
}
