import assert from 'node:assert/strict';
import dns from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import https from 'node:https';
import { Readable } from 'node:stream';
import test from 'node:test';
import { scanDocument } from '../src/scan-worker.js';

function mockSite(t, contentType) {
  const paths = [];
  t.mock.method(dns, 'lookup', async () => [{ address: '8.8.8.8', family: 4 }]);
  t.mock.method(https, 'request', (url, _options, onResponse) => {
    paths.push(url.pathname);
    const request = new EventEmitter();
    request.end = () => {
      const robots = url.pathname === '/robots.txt';
      const response = Readable.from(robots ? [] : [Buffer.from('<title>Private title</title>')]);
      response.statusCode = robots ? 404 : 200;
      response.headers = robots ? {} : { 'content-type': contentType };
      onResponse(response);
    };
    return request;
  });
  return paths;
}

test('builds findings after robots evaluation and stores only the final origin', async (t) => {
  const paths = mockSite(t, 'text/html; charset="UTF-8"');
  const report = await scanDocument('https://example.com/private-path?token=secret');
  assert.deepEqual(paths, ['/robots.txt', '/private-path']);
  assert.equal(report.scope, 'single-http-document');
  assert.equal(report.source, 'https://example.com');
  assert.deepEqual(report.findings.map(({ status }) => status), ['fail', 'pass', 'fail', 'not-applicable', 'not-applicable', 'fail']);
  assert.doesNotMatch(JSON.stringify(report), /private-path|secret|Private title/);
});

test('rejects explicit unsupported encodings before generating findings', async (t) => {
  mockSite(t, 'text/html; charset=windows-1252');
  await assert.rejects(scanDocument('https://example.com'), /Unsupported document charset/);
});

test('cancellation prevents DNS and HTTP work', async (t) => {
  const paths = mockSite(t, 'text/html');
  await assert.rejects(scanDocument('https://example.com', { signal: AbortSignal.abort() }), {
    name: 'AbortError',
  });
  assert.deepEqual(paths, []);
  assert.equal(dns.lookup.mock.callCount(), 0);
});

test('inspects valid UTF-8 when the response omits a charset', async (t) => {
  mockSite(t, 'text/html');
  const report = await scanDocument('https://example.com');
  assert.equal(report.findings[1].status, 'pass');
});
