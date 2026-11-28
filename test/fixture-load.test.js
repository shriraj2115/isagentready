import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import pg from 'pg';
import { startFixtureJobs } from '../src/fixture-job-worker.js';
import { createLocalReportServer } from '../src/local-reports.js';
import { postgresReportStore } from '../src/postgres-report-store.js';

const fixture = 'test/fixtures/regression-baseline.html';
const apiToken = 'fixture-load-test-operator-token-12345';

async function request(origin, path, { method = 'GET', key } = {}) {
  const start = performance.now();
  const headers = { authorization: 'Bearer ' + apiToken };
  if (key !== undefined) headers['idempotency-key'] = key;
  const response = await fetch(origin + path, { method, headers, signal: AbortSignal.timeout(5000) });
  const body = await response.json();
  return { status: response.status, body, headers: response.headers, ms: performance.now() - start };
}

function timings(milliseconds) {
  const sorted = [...milliseconds].sort((a, b) => a - b);
  const percentile = (fraction) => Number(sorted[Math.ceil(fraction * sorted.length) - 1].toFixed(1));
  return { count: sorted.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95), maxMs: percentile(1) };
}

async function drain(origin, scans) {
  const waiting = new Map(scans.map(({ body }) => [body.id, performance.now()]));
  const completed = [];
  const deadline = performance.now() + 10000;
  while (waiting.size && performance.now() < deadline) {
    await Promise.all([...waiting].map(async ([id, start]) => {
      const { status, body } = await request(origin, '/v1/scans/' + id);
      assert.equal(status, 200);
      assert.equal(body.id, id);
      if (body.state !== 'completed') {
        assert.ok(['queued', 'running'].includes(body.state), `unexpected terminal state ${body.state}`);
        return;
      }
      assert.equal(body.reportUrl, '/v1/reports/' + id);
      completed.push({ url: body.reportUrl, drainMs: performance.now() - start });
      waiting.delete(id);
    }));
    if (waiting.size) await sleep(100);
  }
  assert.equal(waiting.size, 0, 'all accepted scans should drain before the deadline');
  return completed;
}

test('local fixture load sheds excess submissions, preserves reads and recovers', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 30000,
}, async (t) => {
  const capacity = 12;
  const burst = 96;
  const readsPerRoute = 24;
  const connection = new URL(process.env.ISAGENTREADY_TEST_DATABASE_URL);
  const admin = new pg.Client({ connectionString: connection.href });
  const database = 'fixture_load_' + randomBytes(6).toString('hex');
  const stores = [];
  const servers = [];
  let created = false;
  let stopWorker;
  await admin.connect();
  t.after(async () => {
    try {
      await stopWorker?.();
      await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
      await Promise.all(stores.map((store) => store.close()));
      if (created) await admin.query('DROP DATABASE ' + database);
    } finally {
      await admin.end();
    }
  });
  await admin.query('CREATE DATABASE ' + database);
  created = true;
  connection.pathname = '/' + database;
  for (let index = 0; index < 2; index++) {
    const store = await postgresReportStore(connection.href, { maxPending: capacity });
    stores.push(store);
    const server = createLocalReportServer({ store, fixture, apiToken });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
  }
  const origins = servers.map((server) => `http://127.0.0.1:${server.address().port}`);
  const submit = (index, key) => request(origins[index], '/v1/scans', { method: 'POST', key });
  const queue = async () => {
    const sample = await request(origins[0], '/v1/ops/queue');
    assert.equal(sample.status, 200);
    return sample.body.queue;
  };
  const first = await submit(0, 'warmup');
  assert.equal(first.status, 202);
  stopWorker = startFixtureJobs(stores[0].jobs, fixture);
  const [warmup] = await drain(origins[0], [first]);
  await stopWorker();
  stopWorker = undefined;

  const [submissions, previews, statuses] = await Promise.all([
    Promise.all(Array.from({ length: burst }, (_, index) => submit(index % origins.length, 'burst-' + index))),
    Promise.all(Array.from({ length: readsPerRoute }, (_, index) =>
      request(origins[index % origins.length], warmup.url + '/preview'))),
    Promise.all(Array.from({ length: readsPerRoute }, (_, index) =>
      request(origins[index % origins.length], '/v1/scans/' + first.body.id))),
  ]);
  const accepted = submissions.filter(({ status }) => status === 202);
  const rejected = submissions.filter(({ status }) => status === 503);
  assert.equal(accepted.length, capacity);
  assert.equal(rejected.length, burst - capacity);
  assert.equal(new Set(accepted.map(({ body }) => body.id)).size, capacity);
  for (const response of rejected) {
    assert.equal(response.headers.get('retry-after'), '5');
    assert.deepEqual(response.body, { error: 'scan-queue-full' });
  }
  for (const response of previews) {
    assert.equal(response.status, 200);
    assert.equal(response.body.assessment.score, 100);
  }
  for (const response of statuses) {
    assert.equal(response.status, 200);
    assert.equal(response.body.state, 'completed');
    assert.equal(response.body.reportUrl, warmup.url);
  }
  const saturated = await queue();
  assert.equal(saturated.queued, capacity);
  assert.equal(saturated.running, 0);
  assert.equal(saturated.capacity, capacity);
  const acceptedIndex = submissions.findIndex(({ status }) => status === 202);
  const replay = await submit((acceptedIndex + 1) % origins.length, 'burst-' + acceptedIndex);
  assert.equal(replay.status, 202);
  assert.deepEqual(replay.body, submissions[acceptedIndex].body);

  stopWorker = startFixtureJobs(stores[0].jobs, fixture);
  const completed = await drain(origins[1], accepted);
  await Promise.all(completed.map(async ({ url }) => {
    const report = await request(origins[1], url);
    assert.equal(report.status, 200);
    assert.equal(report.body.assessment.score, 100);
  }));
  assert.deepEqual(await queue(), {
    queued: 0, running: 0, expiredLeases: 0, oldestQueuedAgeSeconds: null, capacity,
  });
  const recovery = await submit(1, 'recovery');
  assert.equal(recovery.status, 202);
  await drain(origins[0], [recovery]);

  t.diagnostic(JSON.stringify({
    apiInstances: origins.length, workers: 1, capacity, accepted: accepted.length, rejected: rejected.length,
    acceptedSubmit: timings(accepted.map(({ ms }) => ms)), rejectedSubmit: timings(rejected.map(({ ms }) => ms)),
    preview: timings(previews.map(({ ms }) => ms)), status: timings(statuses.map(({ ms }) => ms)),
    drain: timings(completed.map(({ drainMs }) => drainMs)),
  }));
});
