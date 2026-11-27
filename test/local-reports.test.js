import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFile, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLocalReportServer } from '../src/local-reports.js';
import test from 'node:test';

test('entitlement mode rejects a filesystem report store', () => {
  assert.throws(() => createLocalReportServer({ directory: '/unused', requireReportEntitlement: true }),
    /Report entitlements require the PostgreSQL store/);
});

test('workspace credential configuration rejects ambiguous credentials and filesystem mode', () => {
  const token = 'fixture-workspace-test-credential-123';
  const store = { jobs: {}, readEntitled() {} };
  for (const workspaceTokens of ['{', 'null', '[]', '{}', JSON.stringify({ Bad: token }),
    JSON.stringify({ alpha: 5 }), JSON.stringify({ alpha: 'short' }), JSON.stringify({ alpha: token, beta: token })]) {
    assert.throws(() => createLocalReportServer({ store, workspaceTokens }), /Workspace tokens must be a JSON object/);
  }
  const workspaceTokens = JSON.stringify({ alpha: token });
  assert.throws(() => createLocalReportServer({ store, workspaceTokens, apiToken: token }),
    /Workspace tokens must be a JSON object/);
  assert.throws(() => createLocalReportServer({ directory: '/unused', workspaceTokens }),
    /Workspace tokens require the PostgreSQL store/);
});

test('queue operations require a configured token and bound in-flight database reads', {
  timeout: 8000,
}, async (t) => {
  const token = 'fixture-only-queue-token-1234567890';
  const headers = { authorization: 'Bearer ' + token };
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let reads = 0;
  const queue = { queued: 0, running: 0, expiredLeases: 0, oldestQueuedAgeSeconds: null, capacity: 100 };
  const store = { jobs: {
    async queueSnapshot() {
      reads += 1;
      if (reads === 2) throw new Error('private database failure');
      entered.resolve();
      await release.promise;
      return queue;
    },
  } };
  async function start(options) {
    const server = createLocalReportServer(options);
    t.after(() => {
      release.resolve();
      return new Promise((resolve) => server.close(resolve));
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}/v1/ops/queue`;
  }
  assert.equal((await fetch(await start({ store }))).status, 404);
  assert.equal((await fetch(await start({ directory: '/unused', apiToken: token }), { headers })).status, 404);
  const endpoint = await start({ store, apiToken: token });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: { authorization: 'Bearer wrong' } })).status, 401);
  const write = await fetch(endpoint, { method: 'POST', headers });
  assert.equal(write.status, 405);
  assert.equal(write.headers.get('allow'), 'GET');
  assert.equal(reads, 0);

  const pending = fetch(endpoint, { headers });
  await Promise.race([entered.promise, pending]);
  const busy = await fetch(endpoint, { headers });
  assert.equal(busy.status, 503);
  assert.equal(busy.headers.get('retry-after'), '1');
  assert.deepEqual(await busy.json(), { error: 'queue-metrics-busy' });
  release.resolve();
  const first = await pending;
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await first.json(), { queue, broker: null });
  const failed = await fetch(endpoint, { headers });
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'queue-metrics-unavailable' });
  assert.equal((await fetch(endpoint, { headers })).status, 200);
  assert.equal(reads, 3);
});

test('local service scans, persists and reopens a report across a restart', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-local-reports-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'page.html');
  await copyFile('test/fixtures/regression-baseline.html', fixture);
  const start = async () => {
    const server = createLocalReportServer({ fixture, directory });
    const stop = () => new Promise((resolve) => server.close(resolve));
    t.after(() => server.listening ? stop() : undefined);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return { url: new URL(`http://127.0.0.1:${server.address().port}/`), stop };
  };

  const first = await start();
  const home = await fetch(first.url);
  assert.equal(home.status, 200);
  const emptyPage = await home.text();
  assert.match(emptyPage, /Scan fixture/);
  assert.match(emptyPage, /No saved reports yet/);
  assert.equal((await fetch(new URL('/reports', first.url), {
    method: 'POST', headers: { origin: 'https://outside.invalid' },
  })).status, 403);
  assert.deepEqual(await readdir(directory), ['page.html']);

  const result = await fetch(new URL('/reports', first.url), {
    method: 'POST', headers: { origin: first.url.origin }, redirect: 'manual',
  });
  assert.equal(result.status, 303);
  const location = result.headers.get('location');
  assert.match(location, /^\/reports\/[0-9a-f-]{36}$/);
  assert.deepEqual(await readdir(directory), [location.split('/').at(-1) + '.json', 'page.html']);
  await writeFile(fixture, '<html><main>Updated page</main>');
  const secondResult = await fetch(new URL('/reports', first.url), {
    method: 'POST', headers: { origin: first.url.origin }, redirect: 'manual',
  });
  assert.equal(secondResult.status, 303);
  const secondLocation = secondResult.headers.get('location');
  const ids = [location, secondLocation].map((path) => path.split('/').at(-1));
  await first.stop();

  await writeFile(join(directory, 'notes.json'), '{}');
  const oldReportIds = Array.from({ length: 20 }, (_, index) =>
    `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`);
  for (const [index, id] of oldReportIds.entries()) {
    const path = join(directory, id + '.json');
    await writeFile(path, '{}');
    await utimes(path, index + 1, index + 1);
  }
  const restarted = await start();
  const history = await (await fetch(restarted.url)).text();
  assert.match(history, /Recent reports/);
  assert.match(history, /Compare reports/);
  const compare = new URL('/compare', restarted.url);
  compare.search = new URLSearchParams({ before: ids[0], after: ids[1] });
  const comparison = await fetch(compare);
  assert.equal(comparison.status, 200);
  const html = await comparison.text();
  assert.match(html, /<h2>document-title<\/h2>\s*<p>Regression<\/p>/);
  compare.searchParams.set('before', '../notes');
  assert.equal((await fetch(compare)).status, 400);
  compare.searchParams.set('before', 'ffffffff-ffff-ffff-ffff-ffffffffffff');
  assert.equal((await fetch(compare)).status, 404);
  assert.ok(history.includes(`href="${location}"`));
  assert.equal([...history.matchAll(/href="\/reports\//g)].length, 20);
  assert.ok(history.indexOf(location) < history.indexOf(oldReportIds.at(-1)));
  assert.ok(!history.includes(oldReportIds[0]));
  assert.doesNotMatch(history, /notes\.json|No saved reports yet/);
  const previewResponse = await fetch(new URL('/v1' + secondLocation + '/preview', restarted.url));
  assert.equal(previewResponse.status, 200);
  const preview = await previewResponse.json();
  assert.deepEqual(Object.keys(preview), [
    'schemaVersion', 'scope', 'summary', 'assessment', 'examples', 'additionalIssueCount',
  ]);
  assert.equal(preview.examples.length, 2);
  assert.ok(preview.examples.every((item) => Object.keys(item).join(',') === 'id,remediation'));
  assert.equal(preview.additionalIssueCount, preview.summary.fail - 2);
  assert.ok(preview.additionalIssueCount > 0);
  assert.equal(preview.assessment.coveragePercent, 100);
  const report = await fetch(new URL(location, restarted.url));
  assert.equal(report.status, 200);
  assert.equal(report.headers.get('cache-control'), 'no-store');
  const reportHtml = await report.text();
  assert.match(reportHtml, /Score: 100 · Coverage: 100%/);
  assert.ok(reportHtml.includes(`href="${location}.json"`));
  const download = await fetch(new URL(location + '.json', restarted.url));
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type'), /^application\/json/);
  assert.equal(download.headers.get('content-disposition'), `attachment; filename="isagentready-${ids[0]}.json"`);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await download.json(), JSON.parse(await readFile(join(directory, ids[0] + '.json'), 'utf8')));
  assert.equal((await fetch(new URL('/reports/notes.json', restarted.url))).status, 404);
  assert.equal((await fetch(new URL('/reports/00000000-0000-0000-0000-000000000000', restarted.url))).status, 404);
  assert.equal((await fetch(new URL('/reports/unrecognized', restarted.url))).status, 404);
  const savedPath = join(directory, ids[0] + '.json');
  const saved = JSON.parse(await readFile(savedPath, 'utf8'));
  assert.match(saved.integrity.sha256, /^[a-f0-9]{64}$/);
  saved.findings[0].status = 'fail';
  await writeFile(savedPath, JSON.stringify(saved));
  compare.searchParams.set('before', ids[0]);
  const unavailable = await fetch(new URL('/v1' + location, restarted.url));
  assert.equal(unavailable.status, 500);
  assert.deepEqual(await unavailable.json(), { error: 'report-unavailable' });
  const corruptPreview = await fetch(new URL('/v1' + location + '/preview', restarted.url));
  assert.equal(corruptPreview.status, 500);

  for (const path of [location, location + '.json', compare]) {
    assert.equal((await fetch(new URL(path, restarted.url))).status, 500);
  }

});
