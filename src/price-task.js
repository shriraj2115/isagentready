import { parse } from 'parse5';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

function offerKey(offer) {
  if (offer?.['@type'] !== 'Offer' || typeof offer.priceCurrency !== 'string' ||
      !/^[A-Z]{3}$/.test(offer.priceCurrency)) return null;
  const { price } = offer;
  if (typeof price !== 'string' && typeof price !== 'number') return null;
  const amount = String(price);
  if (!/^\d{1,12}(?:\.\d{1,6})?$/.test(amount)) return null;
  const [integer, fraction = ''] = amount.split('.');
  return `${offer.priceCurrency}:${Number(integer)}.${fraction.replace(/0+$/, '')}`;
}

function collectOffers(data, prices) {
  const pending = [data];
  while (pending.length) {
    const node = pending.pop();
    if (Array.isArray(node)) {
      for (const item of node) pending.push(item);
      continue;
    }
    if (!node || typeof node !== 'object') continue;
    if (Array.isArray(node['@graph'])) pending.push(node['@graph']);
    if (node['@type'] !== 'Product') continue;
    const offers = Array.isArray(node.offers) ? node.offers : [node.offers];
    for (const offer of offers) {
      const key = offerKey(offer);
      if (key === null) continue;
      prices.add(key);
      if (prices.size > 1) return;
    }
  }
}

function parseFixture(html) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_DOCUMENT_BYTES) {
    throw new RangeError('Expected bounded HTML fixture');
  }
  return parse(html);
}

function expectedKey(expected) {
  const target = offerKey({ ...expected, '@type': 'Offer' });
  if (target === null) throw new TypeError('Invalid expected offer');
  return target;
}

function structuredPrices(document) {
  const nodes = [document];
  const prices = new Set();
  while (nodes.length) {
    const node = nodes.pop();
    if (node.tagName === 'script' && node.namespaceURI === 'http://www.w3.org/1999/xhtml' &&
        node.attrs.some(({ name, value }) => name === 'type' && value.trim().toLowerCase() === 'application/ld+json')) {
      let data;
      try {
        data = JSON.parse(node.childNodes[0]?.value ?? '');
      } catch {
        continue;
      }
      collectOffers(data, prices);
      if (prices.size > 1) break;
    }
    for (const child of node.childNodes ?? []) nodes.push(child);
  }
  return prices;
}

function priceOutcome(prices, target) {
  if (prices.size > 1) return 'ambiguous';
  if (!prices.size) return 'missing';
  return prices.has(target) ? 'success' : 'mismatch';
}

function textPrices(document) {
  const root = document.childNodes.find(({ tagName }) => tagName === 'html');
  const body = root.childNodes.find(({ tagName }) => tagName === 'body');
  const pending = body ? [body] : [];
  const prices = new Set();
  while (pending.length) {
    const node = pending.pop();
    if (['script', 'style', 'template'].includes(node.tagName) ||
        node.attrs?.some(({ name }) => name === 'hidden')) continue;
    if (node.nodeName === '#text') {
      const match = /^([A-Z]{3})\s+(\d{1,12}(?:\.\d{1,6})?)$/.exec(node.value.trim());
      if (match) prices.add(offerKey({ '@type': 'Offer', priceCurrency: match[1], price: match[2] }));
      if (prices.size > 1) break;
    }
    for (const child of node.childNodes ?? []) pending.push(child);
  }
  return prices;
}

export function verifyPriceTask(html, expected) {
  return priceOutcome(structuredPrices(parseFixture(html)), expectedKey(expected));
}

export function verifyTextPriceTask(html, expected) {
  return priceOutcome(textPrices(parseFixture(html)), expectedKey(expected));
}

export function comparePriceProfiles(html, expected) {
  const target = expectedKey(expected);
  const document = parseFixture(html);
  const text = textPrices(document);
  const structured = structuredPrices(document);
  let agreement = 'inconclusive';
  if (text.size === 1 && structured.size === 1) {
    agreement = structured.has(text.values().next().value) ? 'agree' : 'disagree';
  }
  return {
    text: priceOutcome(text, target),
    structured: priceOutcome(structured, target),
    agreement,
  };
}
