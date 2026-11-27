import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createLocalReportServer } from '../src/local-reports.js';

test('saves, reloads and exports fixture reports through PostgreSQL', {
  skip: !process.env.ISAGENTREADY_TEST_DATABASE_URL,
  timeout: 12000,
}, async (t) => {
  const { postgresReportStore } = await import('../src/postgres-report-store.js');
  async function start() {
    const store = await postgresReportStore(process.env.ISAGENTREADY_TEST_DATABASE_URL);
    const server = createLocalReportServer({ fixture: 'test/fixtures/regression-baseline.html', store });
    const stop = async () => {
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
  const path = scanned.headers.get('location');
  await first.stop();

  const reopened = await start();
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
