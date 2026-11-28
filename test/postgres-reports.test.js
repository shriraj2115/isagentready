import { spawn } from 'node:child_process';
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startFixtureJobs } from '../src/fixture-job-worker.js';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createLocalReportServer } from '../src/local-reports.js';

test('saves, reloads and exports fixture reports through PostgreSQL', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  async function start(fixture = 'test/fixtures/regression-baseline.html') {
    const store = await postgresReportStore(process.env.ISAGENTREADY_TEST_DATABASE_URL);
    const server = createLocalReportServer({ fixture, store });
    const stopJobs = startFixtureJobs(store.jobs, fixture);
    const stop = async () => {
      await stopJobs();
      await new Promise((resolve) => server.close(resolve));
      await store.close();
    };
    t.after(() => server.listening ? stop() : undefined);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { origin: `http://127.0.0.1:${server.address().port}`, stop };
  }

  const first = await start();
  const scanned = await fetch(first.origin + '/reports', {
    method: 'POST', headers: { origin: first.origin }, redirect: 'manual',
  });
  assert.equal(scanned.status, 303);
  const statusPath = scanned.headers.get('location');
  assert.match(statusPath, /^\/scans\//);
  let path;
  for (let attempt = 0; attempt < 40; attempt++) {
    const page = await fetch(first.origin + statusPath);
    assert.equal(page.status, 200);
    const content = await page.text();
    path = /href="(\/reports\/[^"]+)">Open report/.exec(content)?.[1];
    if (path) {
      assert.doesNotMatch(content, /Compare with previous report/);
      break;
    }
    assert.match(content, /Refresh status/);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.ok(path);
  assert.equal((await fetch(first.origin + '/scans/invalid')).status, 404);
  await first.stop();

  const reopened = await start('test/fixtures/regression-negative.html');
  const history = await fetch(reopened.origin);
  assert.ok((await history.text()).includes(path));
  const download = await fetch(reopened.origin + path + '.json');
  assert.equal(download.status, 200);
  const saved = await download.json();
  assert.equal(saved.assessment.score, 100);
  const endpoint = reopened.origin + '/v1' + path;
  const api = await fetch(endpoint);
  assert.equal(api.status, 200);
  assert.match(api.headers.get('content-type'), /^application\/json/);
  assert.equal(api.headers.get('cache-control'), 'no-store');
  assert.equal(api.headers.get('content-disposition'), null);
  assert.deepEqual(await api.json(), saved);
  const write = await fetch(endpoint, { method: 'POST' });
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET');
  assert.deepEqual(await write.json(), { error: 'method-not-allowed' });
  for (const id of ['invalid', '00000000-0000-0000-0000-000000000000']) {
    const missing = await fetch(reopened.origin + '/v1/reports/' + id);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: 'not-found' });
  }
  assert.equal((await fetch(reopened.origin + '/reports/00000000-0000-0000-0000-000000000000')).status, 404);

  const next = await fetch(reopened.origin + '/reports', {
    method: 'POST', headers: { origin: reopened.origin }, redirect: 'manual',
  });
  assert.equal(next.status, 303);
  const nextStatus = next.headers.get('location');
  let compare;
  for (let attempt = 0; attempt < 50; attempt++) {
    const response = await fetch(reopened.origin + nextStatus);
    assert.equal(response.status, 200);
    compare = /href="(\/compare\?[^"]+)">Compare with previous report/.exec(await response.text())?.[1];
    if (compare) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const before = path.split('/').at(-1);
  const after = nextStatus.split('/').at(-1);
  assert.equal(compare, `/compare?before=${before}&amp;after=${after}`);
  const comparison = await fetch(reopened.origin + compare.replace('&amp;', '&'));
  assert.equal(comparison.status, 200);
  const comparisonPage = await comparison.text();
  assert.match(comparisonPage, /Regression/);
  assert.match(comparisonPage, /Regressed: 6/);
  assert.match(comparisonPage, /Before<\/th><td>100<\/td><td>100% \(6 of 6\)/);
  assert.match(comparisonPage, /After<\/th><td>0<\/td><td>100% \(6 of 6\)/);
});

test('persists and processes idempotent REST scans after reopening the server', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const apiToken = 'fixture-test-token-do-not-use-12345';
  const auth = { authorization: 'Bearer ' + apiToken };
  const directory = await mkdtemp(join(tmpdir(), 'iar-api-scan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'fixture.html');
  await copyFile('test/fixtures/regression-baseline.html', fixture);
  const start = async (processJobs) => {
    const store = await postgresReportStore(process.env.ISAGENTREADY_TEST_DATABASE_URL);
    const server = createLocalReportServer({ fixture, store, apiToken });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const stopJobs = processJobs ? startFixtureJobs(store.jobs, fixture) : async () => {};
    const stop = async () => {
      await stopJobs();
      await new Promise((resolve) => server.close(resolve));
      await store.close();
    };
    t.after(() => server.listening ? stop() : undefined);
    return { origin: `http://127.0.0.1:${server.address().port}`, stop };
  };

  const first = await start(false);
  const submit = (headers) => fetch(first.origin + '/v1/scans', { method: 'POST', headers });
  const denied = await submit({});
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('www-authenticate'), 'Bearer');
  assert.equal((await submit({ authorization: 'Bearer incorrect' })).status, 401);
  assert.equal((await submit(auth)).status, 400);
  assert.equal((await submit({ ...auth, origin: 'https://outside.invalid' })).status, 403);
  const opts = { ...auth, 'idempotency-key': 'rest-fixture-1' };
  const [a, b] = await Promise.all([submit(opts), submit(opts)]);
  assert.equal(a.status, 202);
  assert.equal(b.status, 202);
  const job = await a.json();
  assert.deepEqual(await b.json(), job);
  assert.equal(job.state, 'queued');
  const path = a.headers.get('location');
  assert.equal(path, '/v1/scans/' + job.id);
  const queued = await submit({ ...auth, 'idempotency-key': 'cancel-fixture-1' });
  assert.equal(queued.status, 202);
  const cancelPath = queued.headers.get('location');
  const cancel = (headers) => fetch(first.origin + cancelPath, { method: 'DELETE', headers });
  assert.equal((await cancel({})).status, 401);
  assert.equal((await cancel({ ...auth, origin: 'https://outside.invalid' })).status, 403);
  const cancelled = await cancel(auth);
  assert.equal(cancelled.status, 200);
  const cancelledJob = await cancelled.json();
  assert.equal(cancelledJob.state, 'cancelled');
  assert.deepEqual(await (await cancel(auth)).json(), cancelledJob);
  const ui = await submit({ ...auth, 'idempotency-key': 'cancel-from-status-page' });
  assert.equal(ui.status, 202);
  const { id: uiId } = await ui.json();
  const uiPath = first.origin + '/scans/' + uiId;
  const cancelForm = await fetch(uiPath);
  assert.match(await cancelForm.text(), /<button>Cancel scan<\/button>/);
  assert.equal((await fetch(uiPath + '/cancel', { method: 'POST' })).status, 403);
  assert.equal((await fetch(first.origin + '/scans/invalid/cancel', {
    method: 'POST', headers: { origin: first.origin },
  })).status, 404);
  const formResponse = await fetch(uiPath + '/cancel', {
    method: 'POST', headers: { origin: first.origin }, redirect: 'manual',
  });
  assert.equal(formResponse.status, 303);
  assert.equal(formResponse.headers.get('location'), '/scans/' + uiId);
  const cancelledPage = await (await fetch(uiPath)).text();
  assert.match(cancelledPage, /The scan was cancelled/);
  assert.doesNotMatch(cancelledPage, /Cancel scan|Open report/);
  await first.stop();

  const second = await start(true);
  let status;
  for (let attempt = 0; attempt < 40; attempt++) {
    const response = await fetch(second.origin + path, { headers: auth });
    assert.equal(response.status, 200);
    status = await response.json();
    if (status.state === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(status.state, 'completed');
  assert.equal((await fetch(second.origin + path, { method: 'DELETE', headers: auth })).status, 409);
  const cancelledStatus = await fetch(second.origin + cancelPath, { headers: auth });
  assert.deepEqual(await cancelledStatus.json(), cancelledJob);
  const history = await (await fetch(second.origin)).text();
  assert.match(history, /Recent scans/);
  assert.ok(history.includes(`href="/scans/${cancelledJob.id}"`));
  assert.match(history, /· cancelled ·/);
  assert.ok(history.includes(`href="/scans/${job.id}"`));
  assert.match(history, /· completed ·/);

  assert.equal((await fetch(second.origin + '/v1/reports/' + cancelledJob.id, { headers: auth })).status, 404);

  assert.equal((await fetch(second.origin + path)).status, 401);
  assert.equal((await fetch(second.origin + status.reportUrl)).status, 401);
  const report = await fetch(second.origin + status.reportUrl, { headers: auth });
  assert.equal(report.status, 200);
  assert.equal((await report.json()).assessment.score, 100);
  assert.equal((await fetch(second.origin + '/v1/scans/invalid', { headers: auth })).status, 404);
  await writeFile(fixture, '<title>Changed fixture</title>');
  const conflict = await fetch(second.origin + '/v1/scans', { method: 'POST', headers: opts });
  assert.equal(conflict.status, 409);
  assert.deepEqual(await conflict.json(), { error: 'idempotency-conflict' });
  await writeFile(fixture, Buffer.from([0xff]));
  const invalidFixture = await fetch(second.origin + '/v1/scans', {
    method: 'POST', headers: { ...auth, 'idempotency-key': 'invalid-fixture' },
  });
  assert.equal(invalidFixture.status, 202);
  const failedPath = invalidFixture.headers.get('location');
  let failed;
  for (let attempt = 0; attempt < 40; attempt++) {
    failed = await (await fetch(second.origin + failedPath, { headers: auth })).json();
    if (failed.state === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error, 'fixture-scan-failed');
  assert.equal(failed.reportUrl, undefined);
  const failurePage = await fetch(second.origin + '/scans/' + failed.id);
  assert.equal(failurePage.status, 200);
  assert.match(await failurePage.text(), /Check that the fixture is readable/);

});

test('reconnects after PostgreSQL closes an idle report connection', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = new URL(process.env.ISAGENTREADY_TEST_DATABASE_URL);
  const application = `iar-reconnect-${process.pid}`;
  connection.searchParams.set('application_name', application);
  const store = await postgresReportStore(connection.href);
  t.after(() => store.close());
  const admin = new pg.Client({ connectionString: process.env.ISAGENTREADY_TEST_DATABASE_URL });
  await admin.connect();
  t.after(() => admin.end());

  const { rows } = await admin.query(
    "SELECT pg_terminate_backend(pid, 3000) AS terminated FROM pg_stat_activity WHERE application_name = $1 AND state = 'idle'",
    [application],
  );
  assert.deepEqual(rows, [{ terminated: true }]);
  const reports = await store.list();
  assert.ok(Array.isArray(reports));
});

test('reclaims expired leases and prevents a stale worker from completing a scan', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connectionString = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  const store = await postgresReportStore(connectionString);
  t.after(() => store.close());
  const admin = new pg.Client({ connectionString });
  await admin.connect();
  t.after(() => admin.end());

  const submitted = await store.jobs.submit('lease-test', '0'.repeat(64));
  const [first, concurrent] = await Promise.all([store.jobs.claim(), store.jobs.claim()]);
  const active = first ?? concurrent;
  assert.equal(active.id, submitted.id);
  assert.equal(Number(Boolean(first)) + Number(Boolean(concurrent)), 1);
  const expire = () => admin.query(
    "UPDATE fixture_scan_jobs SET lease_until = clock_timestamp() - interval '1 second' WHERE id = $1",
    [submitted.id],
  );
  await expire();
  const replacement = await store.jobs.claim();
  assert.notEqual(replacement.lease_id, active.lease_id);
  assert.equal(await store.jobs.finish(active, '{}', null), false);
  await assert.rejects(store.read(submitted.id), { code: 'ENOENT' });
  await expire();
  const last = await store.jobs.claim();
  assert.equal(last.id, submitted.id);
  await expire();

  const unrelated = await store.jobs.submit('lease-test-unrelated', '0'.repeat(64));
  await admin.query('BEGIN');
  try {
    await admin.query('SELECT id FROM fixture_scan_jobs WHERE id = $1 FOR UPDATE', [submitted.id]);
    const next = await store.jobs.claim();
    assert.equal(next.id, unrelated.id);
    assert.equal((await store.jobs.status(submitted.id)).state, 'running');
    assert.equal(await store.jobs.finish(next, null, 'fixture-scan-failed'), true);
  } finally {
    await admin.query('ROLLBACK');
  }
  assert.equal(await store.jobs.claim(), undefined);
  assert.deepEqual(await store.jobs.status(submitted.id), {
    id: submitted.id, state: 'failed', error_code: 'retry-limit',
  });
  const cancelled = await store.jobs.submit('cancel-running-test', '0'.repeat(64));
  const claimed = await store.jobs.claim();
  assert.equal(claimed.id, cancelled.id);
  assert.equal((await store.jobs.cancel(cancelled.id)).state, 'cancelled');
  assert.equal(await store.jobs.finish(claimed, '{}', null), false);
  await assert.rejects(store.read(cancelled.id), { code: 'ENOENT' });

});

test('upgrades the existing scan state constraint and preserves jobs', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { scanJobSchema } = await import('../src/postgres-scan-jobs.js');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = new URL(process.env.ISAGENTREADY_TEST_DATABASE_URL);
  const schema = 'legacy_scan_jobs';
  connection.searchParams.set('options', '-c search_path=' + schema);
  const admin = new pg.Client({ connectionString: connection.href });
  await admin.connect();
  t.after(() => admin.end());

  await admin.query('CREATE SCHEMA legacy_scan_jobs');
  const oldSchema = scanJobSchema.replace(/DO \$migration\$[\s\S]*?\$migration\$;/, '')
    .replace(", 'cancelled'", '');
  await admin.query(oldSchema);
  const id = '05000000-0000-0000-0000-000000000000';
  await admin.query('INSERT INTO fixture_scan_jobs (id, request_key, fixture_sha256) VALUES ($1, $2, $3)',
    [id, 'old-job', '0'.repeat(64)]);
  const store = await postgresReportStore(connection.href);
  t.after(() => store.close());
  assert.equal((await store.jobs.status(id)).state, 'queued');
  assert.equal((await store.jobs.cancel(id)).state, 'cancelled');
});

test('bounds concurrent submissions across service instances while preserving status and replays', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 15000,
}, async (t) => {
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const stores = await Promise.all([0, 1].map(() =>
    postgresReportStore(process.env.ISAGENTREADY_TEST_DATABASE_URL, { maxPending: 3 })));
  const accepted = [];
  t.after(async () => {
    await Promise.all(accepted.map(({ id }) => stores[0].jobs.cancel(id)));
    await Promise.all(stores.map((store) => store.close()));
  });
  const origins = await Promise.all(stores.map(async (store) => {
    const server = createLocalReportServer({ fixture: 'test/fixtures/regression-baseline.html', store });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => new Promise((resolve) => server.close(resolve)));
    return `http://127.0.0.1:${server.address().port}`;
  }));
  const submit = (origin, key) => fetch(origin + '/v1/scans', {
    method: 'POST', headers: { 'idempotency-key': key },
  });
  const responses = await Promise.all(Array.from({ length: 16 }, async (_, index) => {
    const key = 'burst-' + index;
    const response = await submit(origins[index % 2], key);
    if (response.status === 202) accepted.push({ key, ...(await response.json()) });
    return response;
  }));
  assert.equal(accepted.length, 3);
  const busy = responses.filter(({ status }) => status === 503);
  assert.equal(busy.length, 13);
  assert.ok(busy.every((response) => response.headers.get('retry-after') === '5'));

  const job = accepted[0];
  const replay = await submit(origins[1], job.key);
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).id, job.id);
  assert.equal((await fetch(origins[0] + '/v1/scans/' + job.id)).status, 200);
  const form = await fetch(origins[1] + '/reports', { method: 'POST', headers: { origin: origins[1] } });
  assert.equal(form.status, 503);
  assert.equal(form.headers.get('retry-after'), '5');

  await stores[0].jobs.cancel(job.id);
  const resumed = await submit(origins[1], 'burst-after-cancel');
  assert.equal(resumed.status, 202);
  accepted.push(await resumed.json());
});

test('serves report previews and job status while submission connections are blocked', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 15000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const { scanFixture } = await import('../src/controlled-fixture.js');
  const connectionString = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  const fixture = 'test/fixtures/regression-baseline.html';
  const store = await postgresReportStore(connectionString);
  const admin = new pg.Client({ connectionString });
  const server = createLocalReportServer({ fixture, store });
  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    await Promise.all([store.close(), admin.end()]);
  });

  const reportId = '06000000-0000-0000-0000-000000000000';
  await store.save(reportId, JSON.stringify(await scanFixture(fixture)));
  const existing = await store.jobs.submit('admission-stall-existing', '0'.repeat(64));
  await store.jobs.cancel(existing.id);

  await admin.connect();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  await admin.query('SELECT pg_advisory_lock(441906248)');
  const submissions = Array.from({ length: 9 }, (_, index) => fetch(origin + '/v1/scans', {
    method: 'POST', headers: { 'idempotency-key': 'admission-stall-' + index },
  }));
  let finished;
  try {
    const overflow = await Promise.race(submissions);
    assert.equal(overflow.status, 503);
    assert.equal(overflow.headers.get('retry-after'), '5');

    const lockWaiters = async () => {
      const { rows } = await admin.query(`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE pid <> pg_backend_pid() AND wait_event_type = 'Lock'
          AND query = 'SELECT pg_advisory_xact_lock(441906248)'
      `);
      return rows[0].waiting;
    };
    // The overflow response can arrive before both database clients enter
    // the lock wait. Observe the actual wait before exercising the read pool.
    for (let attempt = 0; attempt < 30 && await lockWaiters() < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(await lockWaiters(), 2);

    const [preview, status] = await Promise.all([
      fetch(origin + '/v1/reports/' + reportId + '/preview'),
      fetch(origin + '/v1/scans/' + existing.id),
    ]);
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).assessment.score, 100);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).state, 'cancelled');
    assert.equal(await lockWaiters(), 2);
  } finally {
    await admin.query('SELECT pg_advisory_unlock(441906248)');
    finished = await Promise.allSettled(submissions);
    for (const result of finished) {
      if (result.status === 'fulfilled' && result.value.status === 202) {
        await store.jobs.cancel((await result.value.json()).id);
      }
    }
  }
  assert.equal(finished.filter((result) => result.value?.status === 202).length, 8);
});


test('recovers from a failed capture in a separate fixture worker', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 52000,
}, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-worker-test-'));
  const fixture = join(directory, 'fixture.html');
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(fixture, Buffer.from([0xff]));
  const apiToken = 'fixture-test-token-do-not-use-12345';
  const brokerToken = 'fixture-broker-test-token-do-not-use';
  const config = {
    ...process.env,
    ISAGENTREADY_DATABASE_URL: process.env.ISAGENTREADY_TEST_DATABASE_URL,
    ISAGENTREADY_API_TOKEN: apiToken,
    ISAGENTREADY_EXTERNAL_FIXTURE_WORKER: '1',
    ISAGENTREADY_FIXTURE_BROKER_TOKEN: brokerToken,
  };
  function launch(args, env = config) {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'inherit'] });
    const closed = once(child, 'close');
    t.after(async () => {
      child.kill('SIGTERM');
      await closed;
    });
    return { child, closed };
  }
  const api = launch(['src/serve-fixture.js', fixture, 'unused-in-postgres-mode']);
  const [address] = await Promise.race([
    once(api.child.stdout, 'data'),
    api.closed.then(([code, signal]) => assert.fail(`Fixture API exited before startup (${code ?? signal})`)),
  ]);
  const origin = new URL(address.toString().trim()).origin;
  const headers = { authorization: 'Bearer ' + apiToken };
  const brokerHeaders = { authorization: 'Bearer ' + brokerToken, 'content-type': 'application/json' };
  const broker = origin + '/internal/fixture-jobs/';
  const denied = await fetch(broker + 'claim', { method: 'POST', headers });
  assert.equal(denied.status, 401);
  await denied.body.cancel();
  const invalidCompletion = await fetch(broker + 'finish', {
    method: 'POST', headers: brokerHeaders, body: '{}',
  });
  assert.equal(invalidCompletion.status, 400);
  await invalidCompletion.body.cancel();
  async function submit(key) {
    const response = await fetch(origin + '/v1/scans', {
      method: 'POST',
      headers: { ...headers, 'idempotency-key': key },
    });
    assert.equal(response.status, 202);
    return { ...await response.json(), url: origin + response.headers.get('location') };
  }

  async function readStatus(job) {
    const response = await fetch(job.url, { headers });
    assert.equal(response.status, 200);
    return response.json();
  }

  async function waitForResult(job) {
    const deadline = performance.now() + 21000;
    while (performance.now() < deadline) {
      const status = await readStatus(job);
      if (status.state === 'completed' || status.state === 'failed') return status;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.fail('Timed out waiting for the fixture worker to finish a job.');
  }

  const invalid = await submit('separate-fixture-worker-invalid');
  // Wait through the embedded worker's poll interval before starting the external worker.
  await new Promise((resolve) => setTimeout(resolve, 450));
  assert.equal((await readStatus(invalid)).state, 'queued');
  const workerArgs = ['src/run-fixture-worker.js', fixture];
  if (process.env.ISAGENTREADY_TEST_DOCKER_CAPTURE === '1') workerArgs.push('--docker');
  const workerEnv = { ...config, ISAGENTREADY_FIXTURE_BROKER_URL: origin };
  delete workerEnv.ISAGENTREADY_DATABASE_URL;
  delete workerEnv.ISAGENTREADY_TEST_DATABASE_URL;
  delete workerEnv.ISAGENTREADY_API_TOKEN;
  delete workerEnv.ISAGENTREADY_POSTGRES_PASSWORD;
  const worker = launch(workerArgs, workerEnv);

  const failed = await waitForResult(invalid);
  assert.equal(failed.state, 'failed');
  assert.equal(failed.error, 'fixture-scan-failed');
  assert.equal(failed.reportUrl, undefined);
  const staleCompletion = await fetch(broker + 'finish', {
    method: 'POST', headers: brokerHeaders,
    body: JSON.stringify({ id: invalid.id, lease_id: invalid.id, report: null, error: 'fixture-scan-failed' }),
  });
  assert.equal(staleCompletion.status, 409);
  await staleCompletion.body.cancel();
  const missing = await fetch(origin + '/v1/reports/' + invalid.id, { headers });
  assert.equal(missing.status, 404);

  await copyFile('test/fixtures/regression-baseline.html', fixture);
  const valid = await submit('separate-fixture-worker-valid');
  const status = await waitForResult(valid);
  assert.equal(status.state, 'completed');
  const report = await fetch(origin + status.reportUrl, { headers });
  assert.equal(report.status, 200);
  assert.equal((await report.json()).assessment.score, 100);
  worker.child.kill('SIGTERM');
  assert.deepEqual(await worker.closed, [0, null]);
});
