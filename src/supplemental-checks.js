import { supplementalRuleVersions } from './static-assessment.js';

const attr = (node, key) => node.attrs?.find(attribute => attribute.name === key)?.value;

export function inspectSupplemental(head, body) {
  const meta = head.childNodes.filter(node => node.tagName === 'meta');
  const values = (attribute, key) => meta.filter(node => attr(node, attribute)?.toLowerCase() === key)
    .map(node => attr(node, 'content')?.trim() ?? '');
  const checks = [];
  function record(id, title, locator, observation, guidance) {
    checks.push({ id, version: supplementalRuleVersions[id], title, locator, observation, guidance });
  }
  const viewport = values('name', 'viewport');
  record('viewport-meta', 'Viewport declaration', 'head > meta[name="viewport"]',
    viewport.length > 1 ? 'multiple declarations' : viewport[0] ? 'declared' : 'missing or empty',
    'Presence only. Check for one nonempty viewport declaration and verify the rendered layout separately.');
  const missing = ['og:title', 'og:type', 'og:image', 'og:url'].filter(key => !values('property', key).some(Boolean));
  record('open-graph-basics', 'Open Graph basics', 'head > meta[property]',
    missing.length ? 'missing or empty: ' + missing.join(', ') : 'all four declared',
    'Presence only. Supply the intended title, type, image and URL when sharing previews are required.');
  const robots = values('name', 'robots').flatMap(value => value.toLowerCase().split(/[\s,]+/));
  record('robots-noindex', 'Generic robots meta directive', 'head > meta[name="robots"]',
    robots.includes('noindex') || robots.includes('none') ? 'indexing restriction declared' : 'no explicit noindex detected',
    'Syntax only. Confirm indexing intent with the owner. HTTP headers and crawler-specific directives require separate review.');
  const pending = [body];
  let images = 0;
  let missingAlt = 0;
  while (pending.length) {
    const node = pending.pop();
    if (node.tagName === 'img' && node.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      images++;
      if (attr(node, 'alt') === undefined) missingAlt++;
    }
    for (const child of node.childNodes ?? []) pending.push(child);
  }
  record('image-alt-coverage', 'Image alt attributes', 'body img',
    images ? (images - missingAlt) + ' of ' + images + ' have alt' : 'no images in body',
    'Attribute presence only. Empty alt counts as present for decorative images. Review the meaning of each alternative in context.');
  return checks;
}
