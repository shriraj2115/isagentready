import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import { requestDocument } from '../src/http-transport.js';
import { buildStaticReport } from '../src/static-report.js';
import { MAX_DOCUMENT_BYTES } from '../src/static-evidence.js';

test('reads and bounds a controlled document over a real pinned socket', async (t) => {
  const server = http.createServer((request, response) => {
    assert.equal(request.headers.host, `fixture.invalid:${server.address().port}`);
    response.setHeader('content-type', 'text/html');
    if (request.url === '/compressed' || request.url === '/wrong-type') {
      if (request.url === '/compressed') response.setHeader('content-encoding', 'gzip');
      else response.setHeader('content-type', 'application/json');
      response.flushHeaders();
      return;
    }
    if (request.url === '/stall') {
      response.write('<html>');
      return;
    }
    if (request.url === '/declared-large') {
      response.setHeader('content-length', MAX_DOCUMENT_BYTES + 1);
      response.flushHeaders();
      return;
    }
    if (request.url === '/large') {
      response.write(Buffer.alloc(MAX_DOCUMENT_BYTES));
      response.end('x');
      return;
    }
    response.end('<html lang="en"><title>Controlled fixture</title>');
  });
  server.listen(0, '127.0.0.1');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  await once(server, 'listening');
  const base = `http://fixture.invalid:${server.address().port}`;
  const pinned = { address: '127.0.0.1', family: 4 };
  const read = (path, signal = AbortSignal.timeout(2000)) =>
    requestDocument(new URL(path, base), pinned, signal);
  const response = await read('/');
  const report = buildStaticReport(response.body, { source: response.url });
  assert.equal(report.source, base + '/');
  assert.deepEqual(report.findings.map(({ status }) => status), ['pass', 'pass', 'fail', 'not-applicable', 'not-applicable', 'fail']);
  await assert.rejects(read('/large'), /byte limit/);
  await assert.rejects(read('/declared-large'), /byte limit/);
  await assert.rejects(read('/compressed'), /Unsupported response representation/);
  await assert.rejects(read('/wrong-type'), /Unsupported response representation/);
  await assert.rejects(read('/stall', AbortSignal.timeout(150)), /abort/i);
});
