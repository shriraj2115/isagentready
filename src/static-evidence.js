import { parse } from 'parse5';

export const MAX_DOCUMENT_BYTES = 256 * 1024;

function finding(id, locator, observation, remediation) {
  return {
    id,
    version: 1,
    category: 'semantic-integrity',
    severity: 'warning',
    status: observation === 'nonempty' ? 'pass' : observation === 'absent' ? 'not-applicable' : 'fail',
    evidence: { locator, observation },
    remediation,
  };
}

function attr(node, name) {
  return node.attrs.find((entry) => entry.name === name)?.value;
}

function presence(value) {
  return value?.trim() ? 'nonempty' : 'missing-or-empty';
}

function declaration({ count, value }) {
  return count > 1 ? 'multiple-declarations' : presence(value);
}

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
  const description = { count: 0 };
  const canonical = { count: 0 };
  let title;

  for (const node of head.childNodes) {
    if (node.tagName === 'title') {
      title ??= node.childNodes.find((child) => child.nodeName === '#text')?.value ?? '';
    }
    if (node.tagName === 'meta' && attr(node, 'name')?.toLowerCase() === 'description') {
      description.count++;
      description.value = attr(node, 'content');
    }
    if (node.tagName === 'link' && attr(node, 'rel')?.toLowerCase().split(/[\t\n\f\r ]+/).includes('canonical')) {
      canonical.count++;
      canonical.value = attr(node, 'href');
    }
  }

  return [
    finding('document-language', 'html[lang]', presence(attr(root, 'lang')),
      'Declare the document language on the html element.'),
    finding('document-title', 'head > title', presence(title),
      'Provide a descriptive title in the document head.'),
    finding('meta-description', 'head > meta[name="description"]', declaration(description),
      'Provide one nonempty meta description in the document head.'),
    finding('canonical-declaration', 'head > link[rel~="canonical"]', canonical.count ? declaration(canonical) : 'absent',
      'Declare one nonempty canonical link in the document head when this page has a preferred URL.'),
  ];
}
