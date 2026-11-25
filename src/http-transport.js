import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import ipaddr from 'ipaddr.js';
import { normalizeScanUrl } from './scan-url.js';
import { CRAWLER_USER_AGENT, MAX_ROBOTS_BYTES, createCrawlerPolicy } from './crawler-policy.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

const BLOCKED_V4 = ['192.0.0.0/24', '192.88.99.0/24', '198.18.0.0/15']
  .map((cidr) => ipaddr.parseCIDR(cidr));
const GLOBAL_V6 = ipaddr.parseCIDR('2000::/3');
const BLOCKED_V6 = ['2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']
  .map((cidr) => ipaddr.parseCIDR(cidr));

export function isPublicAddress(value) {
  const address = ipaddr.parse(value);
  if (address.range() !== 'unicast') return false;
  if (address.kind() === 'ipv4') {
    return !BLOCKED_V4.some((range) => address.match(range));
  }
  return address.match(GLOBAL_V6) && !BLOCKED_V6.some((range) => address.match(range));
}

async function resolvePinned(hostname, signal) {
  signal.throwIfAborted();
  let onAbort;
  try {
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const records = await Promise.race([dns.lookup(hostname, { all: true }), aborted]);
    if (!records.length || records.some(({ address }) => !isPublicAddress(address))) {
      throw new Error('Destination DNS returned a prohibited address');
    }
    return records[0];
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/** Internal worker primitive. The caller supplies the applicable crawler policy. */
export async function fetchBoundedDocument(input, { authorize, signal } = {}) {
  if (typeof authorize !== 'function') throw new TypeError('Crawler policy is required');
  const deadline = AbortSignal.timeout(8_000);
  const budget = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let url = new URL(normalizeScanUrl(input));
  const origin = url.origin;
  for (let hop = 0; hop <= 3; hop++) {
    const allowed = await authorize(url.href, budget);
    budget.throwIfAborted();
    if (allowed !== true) throw new Error('Crawler policy declined this URL');
    const pinned = await resolvePinned(url.hostname, budget);
    const response = await requestDocument(url, pinned, budget);
    if (!response.location) return response;
    const next = new URL(normalizeScanUrl(new URL(response.location, url).href));
    if (next.origin !== origin) throw new Error('Cross-origin redirect declined');
    url = next;
  }
  throw new Error('Redirect limit exceeded');
}

/** Worker-only integration. Deployment requires independent network isolation. */
export function fetchCrawlerDocument(input, { signal } = {}) {
  const authorize = createCrawlerPolicy(input, async (target, budget) => {
    const url = new URL(target);
    const pinned = await resolvePinned(url.hostname, budget);
    return requestDocument(url, pinned, budget, { robots: true });
  });
  return fetchBoundedDocument(input, { authorize, signal });
}

// Low-level transport for validated destinations and controlled socket fixtures.
// Call fetchBoundedDocument for untrusted URL input.
export function requestDocument(url, pinned, signal, { robots = false } = {}) {
  const limit = robots ? MAX_ROBOTS_BYTES : MAX_DOCUMENT_BYTES;
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const request = client.request(url, {
      agent: false,
      signal,
      family: pinned.family,
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, [pinned]);
        else callback(null, pinned.address, pinned.family);
      },
      headers: { 'accept-encoding': 'identity', 'user-agent': CRAWLER_USER_AGENT },
      maxHeaderSize: 16 * 1024,
    }, async (response) => {
      try {
        const { headers, statusCode } = response;
        if (robots && statusCode !== 200) {
          resolve({ status: statusCode });
          return;
        }
        if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
          resolve({ location: headers.location });
          return;
        }
        if (statusCode !== 200) throw new Error('Document request did not return HTTP 200');
        const mediaType = robots ? /^text\/plain(?:\s*;|$)/i : /^text\/html(?:\s*;|$)/i;
        if (!mediaType.test(headers['content-type'] ?? '') ||
            (headers['content-encoding'] && headers['content-encoding'] !== 'identity')) {
          throw new Error('Unsupported response representation');
        }
        if (Number(headers['content-length']) > limit) {
          throw new Error('Document byte limit exceeded');
        }
        const chunks = [];
        let bytes = 0;
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > limit) throw new Error('Document byte limit exceeded');
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks, bytes);
        resolve(robots ? { status: statusCode, body } : {
          url: url.href, contentType: headers['content-type'], body,
        });
      } catch (error) {
        reject(error);
      } finally {
        response.destroy();
      }
    });
    request.on('error', reject);
    request.end();
  });
}
