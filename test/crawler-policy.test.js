import assert from 'node:assert/strict';
import test from 'node:test';
import { createCrawlerPolicy, MAX_ROBOTS_BYTES } from '../src/crawler-policy.js';

const origin = 'https://example.com';
const signal = new AbortController().signal;

test('applies crawler-specific rules and reuses one robots fetch per scan', async () => {
  let loads = 0;
  const authorize = createCrawlerPolicy(origin, async (url, requestSignal) => {
    loads++;
    assert.equal(url, origin + '/robots.txt');
    assert.equal(requestSignal, signal);
    return {
      status: 200,
      body: Buffer.from([
        'User-agent: *',
        'Disallow: /',
        'User-agent: IsAgentReadyBot',
        'Disallow: /private',
        'Allow: /private/public$',
      ].join('\n')),
    };
  });
  assert.deepEqual(await Promise.all([
    authorize(origin + '/private', signal),
    authorize(origin + '/private/public', signal),
    authorize(origin + '/private/public/more', signal),
    authorize(origin + '/home', signal),
    authorize('https://other.com/', signal),
  ]), [false, true, false, true, false]);
  assert.equal(loads, 1);
});

test('allows explicitly missing policies and declines other unavailable responses', async () => {
  for (const status of [404, 410, 301, 401, 403, 429, 503]) {
    const authorize = createCrawlerPolicy(origin, async () => ({ status }));
    assert.equal(await authorize(origin, signal), status === 404 || status === 410, String(status));
  }
});

test('declines oversized and invalid UTF-8 policies', async () => {
  for (const body of [Buffer.alloc(MAX_ROBOTS_BYTES + 1), Buffer.from([255])]) {
    const authorize = createCrawlerPolicy(origin, async () => ({ status: 200, body }));
    assert.equal(await authorize(origin, signal), false);
  }
});

test('cancellation prevents loading robots policy', async () => {
  const authorize = createCrawlerPolicy(origin, async () => assert.fail('Unexpected loader call'));
  await assert.rejects(authorize(origin, AbortSignal.abort()), { name: 'AbortError' });
});
