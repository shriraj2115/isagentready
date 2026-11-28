import { copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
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

test('enforces report grants across previews, full views, exports and comparisons', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 15000,
}, async (t) => {
  const { execFile, spawn } = await import('node:child_process');
  const { randomUUID } = await import('node:crypto');
  const { promisify } = await import('node:util');
  const { scanFixtureBytes } = await import('../src/controlled-fixture.js');
  const { addReportIntegrity } = await import('../src/report-integrity.js');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const env = {
    ISAGENTREADY_DATABASE_URL: process.env.ISAGENTREADY_TEST_DATABASE_URL,
    ISAGENTREADY_REQUIRE_REPORT_ENTITLEMENT: '1',
    ISAGENTREADY_API_TOKEN: 'fixture-report-grant-test-1234567890',
  };
  const store = await postgresReportStore(env.ISAGENTREADY_DATABASE_URL);
  t.after(() => store.close());
  const [first, second, missing] = Array.from({ length: 3 }, () => randomUUID());
  const built = await scanFixtureBytes(Buffer.from('<html><main>Fixture</main>'));
  const fullOnly = 'fixture-observation-available-with-grant';
  const firstFinding = built.findings.find(({ status }) => status === 'fail');
  firstFinding.evidence.observation = fullOnly;
  firstFinding.remediation = '<script>escaped example</script>';
  const report = addReportIntegrity(built);
  const other = await scanFixtureBytes(Buffer.from('<html><title>Second</title><main>Fixture</main>'));
  await store.save(first, JSON.stringify(report));
  await store.save(second, JSON.stringify(other));

  const grant = (id) => promisify(execFile)(process.execPath, ['src/grant-fixture-report.js', id], { env, timeout: 5000 });
  async function start() {
    const service = spawn(process.execPath, ['src/serve-fixture.js', 'test/fixtures/regression-baseline.html', '/unused'], {
      env, stdio: ['ignore', 'pipe', 'inherit'],
    });
    const closed = once(service, 'close');
    t.after(async () => {
      service.kill('SIGKILL');
      await closed;
    });
    const [address] = await once(service.stdout, 'data', { signal: AbortSignal.timeout(5000) });
    const origin = new URL(address.toString().trim()).origin;
    return {
      get: (path, headers) => fetch(origin + path, { headers, signal: AbortSignal.timeout(5000) }),
      stop: async () => {
        service.kill('SIGTERM');
        assert.deepEqual(await closed, [0, null]);
      },
    };
  }
  const service = await start();
  const api = '/v1/reports/' + first;
  const html = '/reports/' + first;
  const compare = '/compare?before=' + first + '&after=' + second;
  const token = { authorization: 'Bearer ' + env.ISAGENTREADY_API_TOKEN };
  assert.equal((await service.get(api + '/preview')).status, 401);
  const preview = await service.get(api + '/preview', token);
  assert.equal(preview.status, 200);
  const projected = await preview.json();
  assert.ok(!JSON.stringify(projected).includes(fullOnly));
  assert.equal(projected.examples.length, 2);
  assert.ok(projected.additionalIssueCount > 0);
  const locked = await service.get(api, { ...token, 'x-report-entitlement': 'granted' });
  assert.equal(locked.status, 403);
  assert.deepEqual(await locked.json(), { error: 'report-locked', previewUrl: api + '/preview' });
  const lockedPage = await service.get(html);
  assert.equal(lockedPage.status, 200);
  const markup = await lockedPage.text();
  assert.match(markup, /Full report locked/);
  assert.match(markup, /&lt;script&gt;escaped example&lt;\/script&gt;/);
  assert.doesNotMatch(markup, /fixture-observation-available-with-grant|Download JSON|<script>/);
  const download = await service.get(html + '.json');
  assert.equal(download.status, 403);
  assert.equal(download.headers.get('content-disposition'), null);
  assert.equal((await service.get(compare)).status, 403);
  for (const suffix of ['.html', '/worklist.txt', '/worklist.csv', '/repair.json']) {
    const response = await service.get(html + suffix);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('content-disposition'), null);
  }
  for (const path of ['/compare/download', '/compare/verification.json']) {
    assert.equal((await service.get(compare.replace('/compare', path))).status, 403);
  }
  assert.equal((await service.get('/v1/reports/' + missing, token)).status, 404);
  assert.equal((await service.get('/reports/' + missing)).status, 404);
  await assert.rejects(() => grant(missing), { code: 1, stderr: 'Report not found.\n' });

  for (const result of await Promise.all([grant(first), grant(first)])) {
    assert.deepEqual(JSON.parse(result.stdout), { reportId: first, access: 'granted' });
  }
  const unlocked = await service.get(api, token);
  assert.equal(unlocked.status, 200);
  assert.deepEqual(await unlocked.json(), report);
  assert.match(await (await service.get(html)).text(), /fixture-observation-available-with-grant/);
  assert.equal((await service.get(compare)).status, 403);
  await grant(second);
  assert.equal((await service.get(compare)).status, 200);
  for (const suffix of ['.html', '/worklist.txt', '/worklist.csv', '/repair.json']) {
    assert.equal((await service.get(html + suffix)).status, 200);
  }
  for (const path of ['/compare/download', '/compare/verification.json']) {
    assert.equal((await service.get(compare.replace('/compare', path))).status, 200);
  }
  await service.stop();

  const restarted = await start();
  const exported = await restarted.get(html + '.json');
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(await exported.json(), report);
  assert.deepEqual(await (await restarted.get(api + '/preview', token)).json(), projected);
  await restarted.stop();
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

test('upgrades existing jobs and reports into the local operator scope', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = new URL(process.env.ISAGENTREADY_TEST_DATABASE_URL);
  const schema = 'legacy_scan_jobs';
  connection.searchParams.set('options', '-c search_path=' + schema);
  const admin = new pg.Client({ connectionString: connection.href });
  await admin.connect();
  t.after(() => admin.end());

  await admin.query('CREATE SCHEMA legacy_scan_jobs');
  await admin.query(`
    CREATE TABLE scanner_reports (
      id uuid PRIMARY KEY, saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), report_json text NOT NULL
    );
    CREATE TABLE fixture_scan_jobs (
      id uuid PRIMARY KEY, request_key text NOT NULL UNIQUE, fixture_sha256 text NOT NULL,
      state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'completed', 'failed')),
      created_at timestamptz NOT NULL DEFAULT clock_timestamp(), attempts integer NOT NULL DEFAULT 0,
      lease_id uuid, lease_until timestamptz, error_code text
    );
  `);
  const id = '05000000-0000-0000-0000-000000000000';
  await admin.query('INSERT INTO fixture_scan_jobs (id, request_key, fixture_sha256) VALUES ($1, $2, $3)',
    [id, 'old-job', '0'.repeat(64)]);
  await admin.query('INSERT INTO scanner_reports (id, report_json) VALUES ($1, $2)', [id, '{}']);
  const store = await postgresReportStore(connection.href);
  t.after(() => store.close());
  assert.equal((await store.jobs.status(id)).state, 'queued');
  assert.equal((await store.jobs.cancel(id)).state, 'cancelled');
  assert.equal((await store.jobs.submit('old-job', '0'.repeat(64))).id, id);
  assert.notEqual((await store.jobs.submit('old-job', '0'.repeat(64), 'workspace')).id, id);
  assert.equal((await store.read(id)).toString(), '{}');
  await assert.rejects(store.read(id, 'workspace'), { code: 'ENOENT' });
});

test('workspace credentials isolate idempotency, scan writes and report access', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 18000,
}, async (t) => {
  const { execFile, spawn } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  const directory = await mkdtemp(join(tmpdir(), 'iar-workspaces-'));
  const socket = join(directory, 'worker.sock');
  const fixture = 'test/fixtures/regression-baseline.html';
  const alpha = 'fixture-alpha-workspace-test-credential';
  const beta = 'fixture-beta-workspace-test-credential';
  const operator = 'fixture-operations-test-credential';
  const service = spawn(process.execPath, ['src/serve-fixture.js', fixture, directory], {
    env: {
      ISAGENTREADY_DATABASE_URL: connection,
      ISAGENTREADY_BROKER_SOCKET: socket,
      ISAGENTREADY_API_TOKEN: operator,
      ISAGENTREADY_WORKSPACE_TOKENS: JSON.stringify({ alpha, beta }),
      ISAGENTREADY_MAX_PENDING_PER_WORKSPACE: '2',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(service, 'close');
  t.after(async () => {
    service.kill('SIGKILL');
    await closed;
    await rm(directory, { recursive: true, force: true });
  });
  const [address] = await once(service.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const origin = new URL(address.toString().trim()).origin;
  const request = (path, token, { method = 'GET', headers = {} } = {}) => fetch(origin + path, {
    method, headers: { ...headers, ...(token && { authorization: 'Bearer ' + token }) },
    signal: AbortSignal.timeout(5000),
  });
  const submit = async (token, key) => {
    const response = await request('/v1/scans', token, { method: 'POST', headers: { 'idempotency-key': key } });
    assert.equal(response.status, 202);
    return response.json();
  };
  const [a, b] = await Promise.all([submit(alpha, 'shared-key'), submit(beta, 'shared-key')]);
  assert.notEqual(a.id, b.id);
  assert.deepEqual(await submit(alpha, 'shared-key'), a);
  assert.deepEqual(await submit(beta, 'shared-key'), b);
  assert.deepEqual(Object.keys(b).sort(), ['id', 'state']);

  const scan = '/v1/scans/' + b.id;
  assert.equal((await request(scan, undefined)).status, 401);
  assert.equal((await request(scan, operator)).status, 401);
  assert.equal((await request(scan, alpha, { headers: { 'x-workspace-id': 'beta' } })).status, 404);
  assert.equal((await request(scan, alpha, { method: 'DELETE' })).status, 404);
  assert.deepEqual(await (await request(scan, beta)).json(), b);
  const cancelled = await submit(beta, 'cancel-own');
  const atQuota = await request('/v1/scans', beta, { method: 'POST', headers: { 'idempotency-key': 'beta-at-quota' } });
  assert.equal(atQuota.status, 429);
  assert.equal(atQuota.headers.get('retry-after'), '5');
  assert.deepEqual(await atQuota.json(), { error: 'workspace-queue-full' });
  const cancelPath = '/v1/scans/' + cancelled.id;
  const cancelledResponse = await request(cancelPath, beta, { method: 'DELETE' });
  assert.equal(cancelledResponse.status, 200);
  assert.equal((await cancelledResponse.json()).state, 'cancelled');
  assert.equal((await request(cancelPath, alpha)).status, 404);
  assert.equal((await request('/v1/ops/queue', alpha)).status, 401);
  assert.equal((await request('/v1/ops/queue', operator)).status, 200);
  for (const path of ['/', '/reports/' + b.id, '/reports/' + b.id + '.json', '/scans/' + b.id,
    `/compare?before=${a.id}&after=${b.id}`]) {
    assert.equal((await request(path, beta)).status, 404);
  }

  const rescan = await submit(beta, 'rescan-own');
  const run = promisify(execFile);
  for (let index = 0; index < 3; index++) {
    const worker = await run(process.execPath, ['src/run-brokered-fixture.js', socket, fixture], { env: {}, timeout: 8000 });
    assert.deepEqual(JSON.parse(worker.stdout), { outcome: 'completed' });
  }
  assert.deepEqual(await (await request(scan, beta)).json(), {
    id: b.id, state: 'completed', reportUrl: '/v1/reports/' + b.id,
  });
  const betaReport = '/v1/reports/' + b.id;
  const alphaReport = '/v1/reports/' + a.id;
  assert.equal((await request(alphaReport + '/preview', alpha)).status, 200);
  assert.equal((await request(alphaReport + '/preview', beta)).status, 404);
  assert.equal((await request(betaReport, alpha)).status, 404);
  assert.equal((await request(betaReport + '/preview', alpha)).status, 404);
  assert.equal((await request(betaReport + '/preview', beta)).status, 200);
  assert.equal((await request(betaReport, beta)).status, 403);
  assert.equal((await request(betaReport + '/repair', beta)).status, 403);
  assert.equal((await request(betaReport + '/repair', alpha)).status, 404);
  assert.equal((await request(betaReport + '/repair', undefined)).status, 401);
  assert.equal((await request(betaReport + '/unlock', beta, { method: 'POST' })).status, 404);

  const store = await postgresReportStore(connection);
  t.after(() => store.close());
  assert.equal(await store.grantReportAccess(b.id), true);
  const opened = await request(betaReport, beta);
  assert.equal(opened.status, 200);
  assert.equal((await opened.json()).assessment.score, 100);
  const repair = await request(betaReport + '/repair', beta);
  assert.equal(repair.status, 200);
  assert.equal((await repair.json()).reportId, b.id);
  assert.equal((await request(betaReport + '/repair', beta, { method: 'POST' })).status, 405);

  const verificationPath = betaReport + '/verification';
  assert.equal((await request(verificationPath, beta)).status, 400);
  assert.equal((await request(verificationPath + '?rescan=' + b.id, beta)).status, 400);
  assert.equal((await request(verificationPath + '?rescan=' + a.id, beta)).status, 404);
  const verifyRescan = () => request(verificationPath + '?rescan=' + rescan.id, beta);
  const lockedRescan = await verifyRescan();
  assert.equal(lockedRescan.status, 403);
  assert.equal((await lockedRescan.json()).previewUrl, '/v1/reports/' + rescan.id + '/preview');
  assert.equal(await store.grantReportAccess(rescan.id), true);
  const verification = await verifyRescan();
  assert.equal(verification.status, 200);
  const { baselineReportId, rescanReportId, regressions } = await verification.json();
  assert.equal(baselineReportId, b.id);
  assert.equal(rescanReportId, rescan.id);
  assert.deepEqual(regressions, []);

  const historyPath = '/v1/scans';
  assert.equal((await request(historyPath, undefined)).status, 401);
  assert.equal((await request(historyPath, operator)).status, 401);
  const response = await request(historyPath, beta, { headers: { 'x-workspace-id': 'alpha' } });
  assert.equal(response.status, 200);
  const { scans } = await response.json();
  assert.deepEqual(scans.map(({ id, state }) => [id, state]), [
    [rescan.id, 'completed'], [cancelled.id, 'cancelled'], [b.id, 'completed'],
  ]);
  assert.equal(scans[0].reportUrl, '/v1/reports/' + rescan.id);
  assert.equal(scans[1].reportUrl, undefined);
  assert.match(scans[0].createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(scans[0]).sort(), ['createdAt', 'id', 'reportUrl', 'state']);
  const alphaHistory = await (await request(historyPath, alpha)).json();
  assert.deepEqual(alphaHistory.scans.map(({ id }) => id), [a.id]);
  assert.equal((await request(historyPath + '?before=invalid', beta)).status, 400);
  assert.deepEqual(await (await request(historyPath + '?before=' + a.id, beta)).json(), { scans: [] });
  const { default: pg } = await import('pg');
  const historyDb = new pg.Client({ connectionString: connection });
  await historyDb.connect();
  t.after(() => historyDb.end());
  const { rows: older } = await historyDb.query(`
    INSERT INTO fixture_scan_jobs (id, workspace_id, request_key, fixture_sha256, state, created_at)
    SELECT gen_random_uuid(), 'beta', 'history-' || sequence, repeat('0', 64), 'cancelled', now() - interval '1 day'
    FROM generate_series(1, 22) AS sequence RETURNING id
  `);
  const firstPage = await (await request(historyPath, beta)).json();
  assert.equal(firstPage.scans.length, 20);
  assert.equal(firstPage.nextCursor, firstPage.scans[19].id);
  const secondPage = await (await request(historyPath + '?before=' + firstPage.nextCursor, beta)).json();
  assert.equal(secondPage.nextCursor, undefined);
  assert.deepEqual([...firstPage.scans, ...secondPage.scans].map(({ id }) => id),
    [rescan.id, cancelled.id, b.id, ...older.map(({ id }) => id).sort()]);
  assert.equal((await request(betaReport, alpha)).status, 404);
  assert.equal((await request(alphaReport, alpha)).status, 403);
  await assert.rejects(store.read(b.id), { code: 'ENOENT' });
  assert.equal(await store.jobs.status(b.id), undefined);
  assert.ok(!(await store.list()).some(({ id }) => id === b.id));
  assert.ok(!(await store.jobs.list()).some(({ id }) => id === b.id));
  service.kill('SIGTERM');
  assert.deepEqual(await closed, [0, null]);
});

test('enforces workspace and global queue limits across API instances', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 15000,
}, async (t) => {
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  const options = { maxPending: 3, maxPendingPerWorkspace: 2 };
  await assert.rejects(postgresReportStore(connection, { maxPendingPerWorkspace: 0 }), /positive integer/);
  const tokens = { alpha: 'alpha-queue-capacity-test-token-123', beta: 'beta-queue-capacity-test-token-123' };
  const stores = [];
  const servers = [];
  const accepted = [];
  t.after(async () => {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
    await Promise.all(accepted.map(({ id, workspace }) => stores[0].jobs.cancel(id, workspace)));
    await Promise.all(stores.map((store) => store.close()));
  });
  for (let index = 0; index < 2; index++) {
    const store = await postgresReportStore(connection, options);
    stores.push(store);
    const server = createLocalReportServer({
      store, fixture: 'test/fixtures/regression-baseline.html', workspaceTokens: JSON.stringify(tokens),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
  }
  const origins = servers.map((server) => `http://127.0.0.1:${server.address().port}`);
  async function submit(index, workspace, key) {
    const response = await fetch(origins[index] + '/v1/scans', {
      method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { authorization: 'Bearer ' + tokens[workspace], 'idempotency-key': key },
    });
    const body = await response.json();
    if (response.status === 202) accepted.push({ id: body.id, key, workspace });
    return { status: response.status, retryAfter: response.headers.get('retry-after'), body };
  }

  const burst = await Promise.all(Array.from({ length: 8 }, (_, index) => submit(index % 2, 'alpha', 'quota-' + index)));
  const admitted = burst.filter(({ status }) => status === 202);
  const workspaceFull = { status: 429, retryAfter: '5', body: { error: 'workspace-queue-full' } };
  const queueFull = { status: 503, retryAfter: '5', body: { error: 'scan-queue-full' } };
  assert.equal(admitted.length, 2);
  assert.deepEqual(burst.filter(({ status }) => status !== 202), Array(6).fill(workspaceFull));
  const [original] = accepted;
  assert.equal((await submit(1, 'beta', original.key)).status, 202);
  assert.deepEqual(await submit(0, 'beta', 'beta-global-limit'), queueFull);
  assert.deepEqual(await submit(1, 'alpha', 'alpha-workspace-limit'), workspaceFull);
  for (const index of [0, 1]) {
    const replay = await submit(index, 'alpha', original.key);
    assert.equal(replay.status, 202);
    assert.equal(replay.body.id, original.id);
  }

  const claimed = await stores[0].jobs.claim();
  assert.ok(admitted.some(({ body }) => body.id === claimed.id));
  assert.deepEqual(await submit(0, 'alpha', 'alpha-still-running'), workspaceFull);
  assert.equal(await stores[0].jobs.finish(claimed, null, 'fixture-scan-failed'), true);
  const resumed = await submit(1, 'alpha', 'alpha-resumed');
  assert.equal(resumed.status, 202);
  assert.deepEqual(await submit(0, 'alpha', 'alpha-full-again'), workspaceFull);
  assert.equal((await stores[1].jobs.cancel(resumed.body.id, 'alpha')).state, 'cancelled');
  assert.equal((await submit(0, 'beta', 'beta-resumed')).status, 202);
  assert.deepEqual(await submit(0, 'beta', 'beta-own-limit'), workspaceFull);
  assert.deepEqual(await submit(1, 'alpha', 'alpha-global-limit'), queueFull);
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

test('serves report and status reads while worker bookkeeping connections are blocked', {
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

  const report = JSON.stringify(await scanFixture(fixture));
  const reportId = '07000000-0000-0000-0000-000000000000';
  await store.save(reportId, report);
  const submitted = await store.jobs.submit('worker-stall-active', '0'.repeat(64));
  const active = await store.jobs.claim();
  assert.equal(active.id, submitted.id);
  const queued = await store.jobs.submit('worker-stall-next', '0'.repeat(64));
  await admin.connect();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  await admin.query('BEGIN');
  await admin.query('LOCK TABLE fixture_scan_jobs IN SHARE MODE');
  const operations = Promise.allSettled([
    store.jobs.claim(),
    ...Array.from({ length: 3 }, () => store.jobs.finish(active, report, null)),
  ]);
  let results;
  try {
    const blocked = async () => {
      const { rows } = await admin.query(`
        SELECT count(*)::int AS waiting FROM pg_locks
        WHERE relation = 'fixture_scan_jobs'::regclass AND NOT granted
      `);
      return rows[0].waiting;
    };
    for (let attempt = 0; attempt < 50 && await blocked() < 2; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(await blocked(), 2);
    const signal = AbortSignal.timeout(1500);
    const [preview, status] = await Promise.all([
      fetch(origin + '/v1/reports/' + reportId + '/preview', { signal }),
      fetch(origin + '/v1/scans/' + active.id, { signal }),
    ]);
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).assessment.score, 100);
    assert.equal(status.status, 200);
    assert.equal((await status.json()).state, 'running');
    assert.equal(await blocked(), 2);
  } finally {
    await admin.query('ROLLBACK');
    results = await operations;
    await store.jobs.cancel(queued.id);
  }
  assert.ok(results.every(({ status }) => status === 'fulfilled'));
  assert.equal(results[0].value.id, queued.id);
  assert.equal(results.filter(({ value }) => value === true).length, 1);
  assert.equal((await store.jobs.status(active.id)).state, 'completed');
  assert.equal((await store.read(active.id)).toString('utf8'), report);
});

test('snapshots only active PostgreSQL jobs with age, capacity and expired leases', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connectionString = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  const store = await postgresReportStore(connectionString, { maxPending: 3 });
  const admin = new pg.Client({ connectionString });
  const jobs = [];
  t.after(async () => {
    await Promise.all(jobs.map(({ id }) => store.jobs.cancel(id)));
    await Promise.all([store.close(), admin.end()]);
  });
  await admin.connect();
  const submit = async (key) => {
    const job = await store.jobs.submit(key, '0'.repeat(64));
    jobs.push(job);
    return job.id;
  };
  const cancelled = await submit('queue-metrics-cancelled');
  await store.jobs.cancel(cancelled);
  const running = await submit('queue-metrics-running');
  assert.equal((await store.jobs.claim()).id, running);
  const runningSnapshot = { queued: 0, running: 1, expiredLeases: 0, oldestQueuedAgeSeconds: null, capacity: 3 };
  assert.deepEqual(await store.jobs.queueSnapshot(), runningSnapshot);
  const older = await submit('queue-metrics-older');
  await submit('queue-metrics-newer');
  await admin.query("UPDATE fixture_scan_jobs SET created_at = statement_timestamp() - interval '90 seconds' WHERE id = $1", [older]);
  await admin.query(`UPDATE fixture_scan_jobs SET created_at = statement_timestamp() - interval '3 hours',
    lease_until = statement_timestamp() - interval '1 second' WHERE id = $1`, [running]);
  const { oldestQueuedAgeSeconds, ...snapshot } = await store.jobs.queueSnapshot();
  assert.deepEqual(snapshot, { queued: 2, running: 1, expiredLeases: 1, capacity: 3 });
  assert.ok(oldestQueuedAgeSeconds >= 90 && oldestQueuedAgeSeconds < 105);
});

test('hands a queued scan to a separate worker over the private broker', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 30000,
}, async (t) => {
  const { execFile, spawn } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { basename, resolve } = await import('node:path');
  const run = promisify(execFile);
  const directory = await mkdtemp(join(tmpdir(), 'iar-worker-'));
  const fixture = join(directory, 'fixture.html');
  const socket = join(directory, 'worker.sock');
  const apiToken = 'fixture-broker-queue-ops-test-token';
  const headers = { authorization: 'Bearer ' + apiToken };
  t.after(() => rm(directory, { recursive: true, force: true }));
  await copyFile('test/fixtures/regression-baseline.html', fixture);
  const service = spawn(process.execPath, ['src/serve-fixture.js', fixture, directory], {
    env: {
      ISAGENTREADY_DATABASE_URL: process.env.ISAGENTREADY_TEST_DATABASE_URL,
      ISAGENTREADY_BROKER_SOCKET: socket,
      ISAGENTREADY_API_TOKEN: apiToken,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(service, 'close');
  t.after(async () => {
    service.kill('SIGKILL');
    await closed;
  });
  const [address] = await once(service.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const origin = new URL(address.toString().trim()).origin;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const submit = (key) => fetch(origin + '/v1/scans', {
    method: 'POST', headers: { ...headers, 'idempotency-key': key },
  });
  const get = (path) => fetch(origin + path, { headers });
  const scan = await submit('brokered-scan');
  assert.equal(scan.status, 202);
  const { id } = await scan.json();
  assert.equal((await fetch(origin + '/claim', { method: 'POST' })).status, 404);
  const metrics = await get('/v1/ops/queue');
  assert.equal(metrics.status, 200);
  const { queue, broker } = await metrics.json();
  assert.equal(queue.queued, 1);
  assert.equal(queue.running, 0);
  assert.deepEqual(broker, {
    claim: { inFlight: 0, limit: 1, rejected: 0 },
    finish: { inFlight: 0, limit: 2, rejected: 0 },
  });
  const workerImage = process.env.ISAGENTREADY_TEST_WORKER_IMAGE;
  const dockerOptions = ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--security-opt', 'no-new-privileges', '--memory', '256m', '--cpus', '1', '--pids-limit', '64',
    '--user', `${process.getuid()}:${process.getgid()}`, '--mount',
    `type=bind,src=${directory},dst=/worker,readonly`];
  const imageArgs = [workerImage, '/app/src/run-brokered-fixture.js', '/worker/worker.sock', '/worker/fixture.html'];
  const nativeArgs = [resolve('src/run-brokered-fixture.js'), socket, fixture];
  const runWorker = () => workerImage
    ? run('docker', [...dockerOptions, ...imageArgs], { timeout: 8000 })
    : run(process.execPath, nativeArgs, { env: {}, timeout: 8000 });

  assert.deepEqual(JSON.parse((await runWorker()).stdout), { outcome: 'completed' });
  const status = await (await get('/v1/scans/' + id)).json();
  assert.equal(status.state, 'completed');
  const report = await get(status.reportUrl);
  assert.equal(report.status, 200);
  assert.equal((await report.json()).assessment.score, 100);
  assert.deepEqual(JSON.parse((await runWorker()).stdout), { outcome: 'idle' });

  const pending = await submit('brokered-fixture-changed');
  assert.equal(pending.status, 202);
  await writeFile(fixture, '<title>Changed</title>');
  assert.deepEqual(JSON.parse((await runWorker()).stdout), { outcome: 'failed' });
  const failed = await (await get(pending.headers.get('location'))).json();
  assert.equal(failed.error, 'fixture-changed');
  assert.equal(failed.reportUrl, undefined);

  await copyFile('test/fixtures/regression-baseline.html', fixture);
  async function enqueue(key) {
    const response = await submit(key);
    assert.equal(response.status, 202);
    return response.headers.get('location');
  }
  async function waitForReport(location) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const response = await get(location);
      assert.equal(response.status, 200);
      const job = await response.json();
      if (job.state === 'completed') {
        const report = await get(job.reportUrl);
        assert.equal(report.status, 200);
        assert.equal((await report.json()).assessment.score, 100);
        return job.reportUrl;
      }
      assert.ok(['queued', 'running'].includes(job.state));
      await new Promise((done) => setTimeout(done, 50));
    }
    assert.fail('Watch worker did not finish the queued scan');
  }
  const first = await enqueue('watch-first');
  const second = await enqueue('watch-second');
  const container = basename(directory);
  const watch = workerImage
    ? spawn('docker', [...dockerOptions, '--name', container, ...imageArgs, '--watch'],
      { stdio: ['ignore', 'pipe', 'inherit'] })
    : spawn(process.execPath, [...nativeArgs, '--watch'], { env: {}, stdio: ['ignore', 'pipe', 'inherit'] });
  const watchClosed = once(watch, 'close');
  let output = '';
  watch.stdout.on('data', (data) => { output += data; });
  const stopWatch = () => workerImage
    ? run('docker', ['stop', '--time', '12', container], { timeout: 15000 })
    : watch.kill('SIGTERM');
  t.after(async () => {
    if (watch.exitCode === null && watch.signalCode === null) {
      if (workerImage) await run('docker', ['rm', '-f', container], { timeout: 5000 }).catch(() => {});
      watch.kill('SIGKILL');
    }
    await watchClosed;
  });
  const reports = await Promise.all([waitForReport(first), waitForReport(second)]);
  reports.push(await waitForReport(await enqueue('watch-later')));
  await stopWatch();
  assert.deepEqual(await watchClosed, [0, null]);
  assert.equal(new Set(reports).size, 3);
  assert.deepEqual(output.trim().split('\n').map((line) => JSON.parse(line)), [
    { outcome: 'completed' }, { outcome: 'completed' }, { outcome: 'completed' },
  ]);

  assert.equal(service.kill('SIGTERM'), true);
  assert.deepEqual(await closed, [0, null]);
  await assert.rejects(stat(socket), { code: 'ENOENT' });
});

test('shares workspace submission rate limits across API instances and renews expired windows', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  await assert.rejects(postgresReportStore(connection, { maxRequestsPerMinute: 0 }), /positive integer/);
  const stores = [];
  const servers = [];
  const accepted = [];
  const tokens = { 'rate-alpha': 'rate-alpha-testing-credential-123', 'rate-beta': 'rate-beta-testing-credential-123' };
  t.after(async () => {
    await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
    await Promise.all(accepted.map(({ id, workspace }) => stores[0].jobs.cancel(id, workspace)));
    await Promise.all(stores.map((store) => store.close()));
  });
  for (let index = 0; index < 2; index++) {
    const store = await postgresReportStore(connection, { maxRequestsPerMinute: 2 });
    stores.push(store);
    const server = createLocalReportServer({
      store, fixture: 'test/fixtures/regression-baseline.html', workspaceTokens: JSON.stringify(tokens),
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    servers.push(server);
  }
  const origin = (index) => 'http://127.0.0.1:' + servers[index].address().port;
  const alpha = 'rate-alpha';
  const beta = 'rate-beta';
  function headers(workspace) {
    return { authorization: 'Bearer ' + tokens[workspace] };
  }
  async function submit(index, workspace, key) {
    const response = await fetch(origin(index) + '/v1/scans', {
      method: 'POST', headers: { ...headers(workspace), 'idempotency-key': key },
      signal: AbortSignal.timeout(5000),
    });
    const body = await response.json();
    if (response.status === 202) accepted.push({ id: body.id, workspace });
    return { status: response.status, retry: response.headers.get('retry-after'), body };
  }

  const first = await submit(0, alpha, 'same-key');
  assert.equal(first.status, 202);
  const replay = await submit(1, alpha, 'same-key');
  assert.equal(replay.status, 202);
  assert.equal(replay.body.id, first.body.id);
  assert.deepEqual(await submit(0, alpha, 'same-key'),
    { status: 429, retry: '60', body: { error: 'workspace-scan-rate-limited' } });
  assert.equal((await submit(1, beta, 'same-key')).status, 202);
  const status = await fetch(origin(1) + '/v1/scans/' + first.body.id, { headers: headers(alpha) });
  assert.equal(status.status, 200);
  assert.equal((await status.json()).state, 'queued');

  const admin = new pg.Client({ connectionString: connection });
  await admin.connect();
  t.after(() => admin.end());
  await admin.query("UPDATE fixture_workspace_scan_rate SET window_started_at = clock_timestamp() - interval '1 minute' WHERE workspace_id = $1", [alpha]);
  const resumed = await submit(1, alpha, 'same-key');
  assert.equal(resumed.status, 202);
  assert.equal(resumed.body.id, first.body.id);
});

test('charges new workspace jobs once per UTC month across API instances', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { default: pg } = await import('pg');
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  const connection = process.env.ISAGENTREADY_TEST_DATABASE_URL;
  await assert.rejects(postgresReportStore(connection, { monthlyScanLimits: '{"quota-alpha":0}' }), /positive integer/);
  const options = { monthlyScanLimits: '{"quota-alpha":1}' };
  const first = await postgresReportStore(connection, options);
  t.after(() => first.close());
  const second = await postgresReportStore(connection, options);
  t.after(() => second.close());
  const admin = new pg.Client({ connectionString: connection });
  await admin.connect();
  t.after(() => admin.end());
  const fixture = 'test/fixtures/regression-baseline.html';
  const { loadJobFixture } = await import('../src/fixture-job-worker.js');
  const { fingerprint } = await loadJobFixture(fixture);
  const workspace = 'quota-alpha';
  const attempts = await Promise.allSettled([
    first.jobs.submit('monthly-first', fingerprint, workspace),
    second.jobs.submit('monthly-second', fingerprint, workspace),
  ]);
  const accepted = attempts.findIndex(({ status }) => status === 'fulfilled');
  assert.notEqual(accepted, -1);
  assert.equal(attempts[1 - accepted].reason.code, 'WORKSPACE_MONTHLY_QUOTA');
  const { id } = attempts[accepted].value;
  const key = ['monthly-first', 'monthly-second'][accepted];
  assert.equal((await first.jobs.cancel(id, workspace)).state, 'cancelled');
  assert.equal((await second.jobs.submit(key, fingerprint, workspace)).id, id);

  const token = 'quota-alpha-testing-credential-123';
  const otherToken = 'quota-beta-testing-credential-123';
  const server = createLocalReportServer({
    store: second, fixture, workspaceTokens: JSON.stringify({ [workspace]: token, 'quota-beta': otherToken }),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const usageUrl = origin + '/v1/usage';
  const usageRequest = (credential, method = 'GET') => fetch(usageUrl, {
    method, headers: { authorization: 'Bearer ' + credential },
  });
  assert.equal((await fetch(usageUrl)).status, 401);
  assert.equal((await usageRequest(token, 'POST')).status, 405);
  const usageResponse = await usageRequest(token);
  assert.equal(usageResponse.status, 200);
  const usage = await usageResponse.json();
  assert.deepEqual([usage.used, usage.limit, usage.remaining], [1, 1, 0]);
  assert.match(usage.startsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);
  const otherUsage = await (await usageRequest(otherToken)).json();
  assert.deepEqual([otherUsage.used, otherUsage.limit, otherUsage.remaining], [0, null, null]);

  const blocked = await fetch(origin + '/v1/scans', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'idempotency-key': 'monthly-blocked' },
  });
  assert.equal(blocked.status, 429);
  const result = await blocked.json();
  assert.equal(result.error, 'workspace-monthly-scan-quota');
  assert.match(result.resetsAt, /^\d{4}-\d{2}-01T00:00:00\.000Z$/);

  const other = await second.jobs.submit('monthly-other', fingerprint, 'quota-beta');
  assert.equal((await first.jobs.cancel(other.id, 'quota-beta')).state, 'cancelled');
  await admin.query(`
    UPDATE fixture_scan_jobs SET created_at = date_trunc('month', now(), 'UTC') - interval '1 second'
    WHERE id = $1
  `, [id]);
  const resetUsage = await (await usageRequest(token)).json();
  assert.deepEqual([resetUsage.used, resetUsage.limit, resetUsage.remaining], [0, 1, 1]);
  assert.equal(resetUsage.resetsAt, result.resetsAt);
  const resumed = await second.jobs.submit('monthly-resumed', fingerprint, workspace);
  assert.ok(resumed.id);
  assert.equal((await first.jobs.cancel(resumed.id, workspace)).state, 'cancelled');
});
