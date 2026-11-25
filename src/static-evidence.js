import { parse } from 'parse5';

export const MAX_DOCUMENT_BYTES = 256 * 1024;

const rules = [
  ['document-language', 'html', 'lang', 'Declare the document language on the html element.'],
  ['document-title', 'title', null, 'Provide a descriptive title in the document head.'],
];

/**
 * Extract bounded, static HTML observations without executing code or
 * retaining page content. The caller supplies bytes already decoded as UTF-8.
 */
export function inspectHtml(html) {
  if (typeof html !== 'string') throw new TypeError('Expected decoded HTML');
  if (Buffer.byteLength(html, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new RangeError('HTML exceeds the static inspection byte limit');
  }

  const document = parse(html);
  const root = document.childNodes.find((node) => node.tagName === 'html');
  const head = root.childNodes.find((node) => node.tagName === 'head');
  const title = head.childNodes.find((node) => node.tagName === 'title');

  return rules.map(([id, element, attribute, remediation]) => {
    const value = attribute
      ? root.attrs.find((entry) => entry.name === attribute)?.value
      : title?.childNodes.find((node) => node.nodeName === '#text')?.value;
    const present = Boolean(value?.trim());
    return {
      id,
      version: 1,
      category: 'semantic-integrity',
      severity: 'warning',
      status: present ? 'pass' : 'fail',
      evidence: { locator: attribute ? `${element}[${attribute}]` : `head > ${element}`, observation: present ? 'nonempty' : 'missing-or-empty' },
      remediation,
    };
  });
}
