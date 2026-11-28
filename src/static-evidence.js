import { verificationStep } from './finding-guidance.js';
import { inspectSupplemental } from './supplemental-checks.js';
import { parse } from 'parse5';

export const MAX_DOCUMENT_BYTES = 256 * 1024;

function finding(id, locator, observation, remediation) {
  const result = {
    id,
    version: 1,
    category: 'semantic-integrity',
    severity: 'warning',
    status: ['nonempty', 'parseable-json'].includes(observation) ? 'pass' : observation === 'absent' ? 'not-applicable' : 'fail',
    evidence: { locator, observation },
    remediation,
  };
  const verification = verificationStep(result);
  return verification ? { ...result, verification } : result;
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

function jsonLdObservation(root) {
  // Walk iteratively through the parsed tree. Template contents live in
  // a separate fragment and are intentionally excluded.
  const pending = [root];
  let found = false;
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName === 'script' && node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
        attr(node, 'type')?.trim().toLowerCase() === 'application/ld+json') {
      found = true;
      const text = node.childNodes.find((child) => child.nodeName === '#text')?.value ?? '';
      try {
        const value = JSON.parse(text);
        if (value === null || typeof value !== 'object') return 'invalid-json-ld-container';
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return 'invalid-json';
      }
    }
    for (const child of node.childNodes ?? []) pending.push(child);
  }
  return found ? 'parseable-json' : 'absent';
}

function mainObservation(body) {
  const pending = [body];
  let count = 0;
  while (pending.length) {
    const node = pending.pop();
    if (node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
        (attr(node, 'hidden') !== undefined ||
          attr(node, 'aria-hidden')?.trim().toLowerCase() === 'true')) continue;
    if (node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
        (node.tagName === 'main' || attr(node, 'role')?.trim().toLowerCase() === 'main')) {
      if (++count > 1) return 'multiple-declarations';
    }
    for (const child of node.childNodes ?? []) pending.push(child);
  }
  return count ? 'nonempty' : 'missing-or-empty';
}

/**
 * Extract bounded, static HTML observations without executing code or
 * retaining page content. The caller supplies bytes already decoded as UTF-8.
 */
export function inspectDocument(html) {
  if (typeof html !== 'string') throw new TypeError('Expected decoded HTML');
  if (Buffer.byteLength(html, 'utf8') > MAX_DOCUMENT_BYTES) {
    throw new RangeError('HTML exceeds the static inspection byte limit');
  }

  const document = parse(html);
  const root = document.childNodes.find((node) => node.tagName === 'html');
  const head = root.childNodes.find((node) => node.tagName === 'head');
  const body = root.childNodes.find((node) => node.tagName === 'body' || node.tagName === 'frameset');
  const description = { count: 0 };
  const canonical = { count: 0 };
  const discovery = { version: 1, feeds: 0, json: 0, markdown: 0, languages: 0 };
  let title;

  for (const node of head.childNodes) {
    if (node.tagName === 'link' && attr(node, 'rel')?.toLowerCase().split(/[\t\n\f\r ]+/).includes('alternate')) {
      const href = attr(node, 'href')?.trim();
      if (href && !href.startsWith('#') && URL.canParse(href, 'https://example.invalid/') &&
          ['https:', 'http:'].includes(new URL(href, 'https://example.invalid/').protocol)) {
        const media = attr(node, 'type')?.split(';')[0].trim().toLowerCase();
        if (['application/rss+xml', 'application/atom+xml'].includes(media)) discovery.feeds++;
        if (['application/json', 'application/ld+json'].includes(media)) discovery.json++;
        if (media === 'text/markdown') discovery.markdown++;
        if (attr(node, 'hreflang')?.trim()) discovery.languages++;
      }
    }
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

  const findings = [
    finding('document-language', 'html[lang]', presence(attr(root, 'lang')),
      'Declare the document language on the html element.'),
    finding('document-title', 'head > title', presence(title),
      'Provide a descriptive title in the document head.'),
    finding('meta-description', 'head > meta[name="description"]', declaration(description),
      'Provide one nonempty meta description in the document head.'),
    finding('canonical-declaration', 'head > link[rel~="canonical"]', canonical.count ? declaration(canonical) : 'absent',
      'Declare one nonempty canonical link in the document head when this page has a preferred URL.'),
    finding('json-ld-syntax', 'script[type="application/ld+json"]', jsonLdObservation(root),
      'Use valid JSON with an object or array at the top level for each JSON-LD block.'),
    finding('main-landmark', 'body main, body [role="main"]', mainObservation(body),
      'Identify one primary content region with a main element or an explicit main role.'),
  ];
  return { findings, discovery, supplementalChecks: inspectSupplemental(head, body) };
}

export function inspectHtml(html) {
  return inspectDocument(html).findings;
}
