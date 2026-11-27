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
  assert.equal((await download.json()).assessment.score, 100);
  assert.equal((await fetch(reopened.origin + '/reports/00000000-0000-0000-0000-000000000000')).status, 404);
});
