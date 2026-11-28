import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { createFixtureBroker, fixtureBrokerJobs } from '../src/local-fixture-broker.js';
import { verifyReportIntegrity } from '../src/report-integrity.js';

test('bounds and authenticates local broker operations and checks the lease result', async (t) => {
  const token = 'fixture-broker-test-token-do-not-use';
  const job = { id: randomUUID(), lease_id: randomUUID(), fixture_sha256: '0'.repeat(64) };
  const pending = [job];
  let failClaim = false;
  let saved;
  const jobs = {
    async claim() {
      if (failClaim) throw new Error('Unavailable');
      return pending.shift();
    },
    async finish(lease, report, error) {
      if (lease.lease_id !== job.lease_id) return false;
      saved = { report, error };
      return true;
    },
  };
  assert.throws(() => createFixtureBroker(jobs, 'short'), /broker token/);
  assert.throws(() => fixtureBrokerJobs('http://example.test:3000/', token), /loopback/);
  const handle = createFixtureBroker(jobs, token);
  const server = createServer((request, response) => handle(request, (status, body) => {
    response.writeHead(status).end(body);
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = 'http://127.0.0.1:' + server.address().port;
  const client = fixtureBrokerJobs(address, token);
  const route = address + '/internal/fixture-jobs/';
  const headers = { authorization: 'Bearer ' + token };
  async function status(action, options = {}) {
    const response = await fetch(route + action, { method: 'POST', headers, ...options });
    await response.body?.cancel();
    return response.status;
  }
  assert.equal(await status('claim', { headers: {} }), 401);
  assert.equal(await status('claim', { method: 'GET' }), 405);
  assert.equal(await status('claim', { body: '{}' }), 400);
  assert.equal(await status('finish', { body: ' '.repeat(264000) }), 413);
  assert.equal(await status('finish', { body: '{' }), 400);
  assert.equal(await status('finish', { body: '{}' }), 400);
  assert.equal(await status('unknown'), 404);

  assert.deepEqual(await client.claim(), job);
  assert.equal(await client.claim(), undefined);
  failClaim = true;
  await assert.rejects(client.claim(), /claim failed/);

  assert.equal(await client.finish({ ...job, lease_id: randomUUID() }, null, 'fixture-scan-failed'), false);
  await assert.rejects(client.finish(job, null, 'unexpected'), /completion failed/);
  assert.equal(await client.finish(job, null, 'fixture-changed'), true);
  assert.deepEqual(saved, { report: null, error: 'fixture-changed' });

  const report = { schemaVersion: 1, scope: 'single-http-document', controlledFixture: true,
    findings: [], summary: {}, assessment: {} };
  await assert.rejects(client.finish(job, JSON.stringify({ ...report, data: 'x'.repeat(262100) }), null),
    /completion failed/);
  assert.equal(await client.finish(job, JSON.stringify(report), null), true);
  assert.equal(saved.error, null);
  const result = JSON.parse(saved.report);
  assert.doesNotThrow(() => verifyReportIntegrity(result));
  assert.equal(result.scope, report.scope);
});
