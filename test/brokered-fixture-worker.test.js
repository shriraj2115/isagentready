import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { promisify } from 'node:util';
import { startFixtureBroker } from '../src/fixture-broker.js';
import { loadJobFixture } from '../src/fixture-job-worker.js';

test('watch backs off on broker failures and finishes its active scan during shutdown', {
  timeout: 12000,
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-watch-'));
  const socket = join(directory, 'worker.sock');
  const fixture = 'test/fixtures/regression-baseline.html';
  const { fingerprint } = await loadJobFixture(fixture);
  const claims = [];
  const completion = Promise.withResolvers();
  const release = Promise.withResolvers();
  let stopBroker;
  let worker;
  let closed;
  t.after(async () => {
    release.resolve();
    worker?.kill('SIGKILL');
    await closed;
    await stopBroker?.();
    await rm(directory, { recursive: true, force: true });
  });
  const job = {
    id: '0a000000-0000-0000-0000-000000000000',
    lease_id: '0b000000-0000-0000-0000-000000000000',
    fixture_sha256: fingerprint,
  };
  const broker = await startFixtureBroker({
    async claim() {
      const count = claims.push(performance.now());
      if (count <= 2) throw new Error('simulate unavailable database');
      return count === 4 ? job : undefined;
    },
    async finish(claimed, report, error) {
      completion.resolve({ claimed, report: JSON.parse(report), error });
      await release.promise;
      return true;
    },
  }, socket);
  stopBroker = broker.close;

  worker = spawn(process.execPath, ['src/run-brokered-fixture.js', socket, fixture, '--watch'], {
    env: {}, stdio: ['ignore', 'pipe', 'pipe'],
  });
  closed = once(worker, 'close');
  const logs = [];
  const output = [];
  const stderr = createInterface({ input: worker.stderr });
  stderr.on('line', (line) => logs.push(line));
  createInterface({ input: worker.stdout }).on('line', (line) => output.push(JSON.parse(line)));

  const finished = await completion.promise;
  assert.deepEqual(finished.claimed, { id: job.id, lease_id: job.lease_id });
  assert.equal(finished.report.assessment.score, 100);
  assert.equal(finished.error, null);
  assert.ok(claims[1] - claims[0] >= 450, 'first retry waits');
  assert.ok(claims[2] - claims[1] >= 950, 'next retry waits twice as long');
  assert.ok(claims[3] - claims[2] >= 450, 'idle queue is polled at a bounded rate');
  const draining = once(stderr, 'line', { signal: AbortSignal.timeout(3000) });
  assert.equal(worker.kill('SIGTERM'), true);
  assert.deepEqual(await draining, ['Fixture worker draining.']);
  release.resolve();
  assert.deepEqual(await closed, [0, null]);
  assert.equal(claims.length, 4);
  assert.deepEqual(output, [{ outcome: 'completed' }]);
  assert.deepEqual(logs, [
    'Fixture broker unavailable, retrying.',
    'Fixture broker recovered.',
    'Fixture worker draining.',
  ]);
});

test('worker reuses its lease and result after the broker reports busy', { timeout: 8000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-busy-'));
  const socket = join(directory, 'worker.sock');
  const fixture = 'test/fixtures/regression-baseline.html';
  const { fingerprint } = await loadJobFixture(fixture);
  const job = {
    id: '0a000000-0000-0000-0000-000000000000',
    lease_id: '0b000000-0000-0000-0000-000000000000',
    fixture_sha256: fingerprint,
  };
  let claims = 0;
  const submissions = [];
  const broker = createServer(async (request, response) => {
    if (request.url === '/claim') {
      claims += 1;
      response.end(JSON.stringify(job));
      return;
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    submissions.push(Buffer.concat(chunks).toString('utf8'));
    response.writeHead(submissions.length < 3 ? 503 : 204).end();
  });
  t.after(async () => {
    await new Promise((resolve) => broker.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  broker.listen(socket);
  await once(broker, 'listening');

  const { stdout } = await promisify(execFile)(process.execPath, ['src/run-brokered-fixture.js', socket, fixture], {
    env: {}, timeout: 6000,
  });
  assert.deepEqual(JSON.parse(stdout), { outcome: 'completed' });
  assert.equal(claims, 1);
  assert.equal(submissions.length, 3);
  assert.equal(new Set(submissions).size, 1);
  const result = JSON.parse(submissions[0]);
  assert.equal(result.id, job.id);
  assert.equal(result.leaseId, job.lease_id);
  assert.equal(result.report.assessment.score, 100);
});
