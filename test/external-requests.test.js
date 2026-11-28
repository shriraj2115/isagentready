import assert from 'node:assert/strict';
import test from 'node:test';
import { renderExternalRequests, summarizeExternalRequests } from '../src/external-requests.js';

test('distinguishes HTTP failures, redirects, cache validation and unavailable evidence', () => {
  const entries = [503, 302, 304, 0].map(status => ({ request: { url: 'https://user:secret@pay.example/private?token=secret' }, response: { status }, time: -1 }));
  entries.push({ request: { url: 'https://store.example/' } }, {}, { request: { url: 'https://pay.example/' }, response: { status: 200 }, time: 24.7 });
  const result = summarizeExternalRequests('https://store.example/cart', { log: { entries } });
  assert.deepEqual(result.groups, [{ origin: 'https://pay.example', requests: 5, redirects: 1, errors: 1, unknown: 1, slowestMs: 25 }]);
  assert.equal(result.excluded, 1);
  assert.doesNotMatch(renderExternalRequests(result), /secret|private\?|token=/);
});
