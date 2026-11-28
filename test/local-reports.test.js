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
  const samplePath = /href="([^"]+)">Explore a sample report/.exec(emptyPage)?.[1];
  assert.equal(samplePath, '/sample');
  const sample = await fetch(new URL(samplePath, first.url));
  assert.equal(sample.status, 200);
  const samplePage = await sample.text();
  assert.match(samplePage, /Sample readiness report/);
  const sampleRescan = /href="([^"]+)">View before-and-after results/.exec(samplePage)?.[1];
  assert.equal(sampleRescan, '/sample/comparison');
  const demoComparison = await fetch(new URL(sampleRescan, first.url));
  assert.equal(demoComparison.status, 200);
  assert.match(await demoComparison.text(), /Verified fixed: 6/);
  const demoRepair = await fetch(new URL('/sample/repair.json', first.url));
  assert.equal(demoRepair.status, 200);
  assert.equal((await demoRepair.json()).tasks.length, 6);
  assert.equal((await fetch(new URL('/sample/unknown', first.url))).status, 404);
  assert.deepEqual(await readdir(directory), ['page.html']);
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
  const reportPage = await fetch(new URL(secondLocation, first.url));
  const savedReport = await reportPage.text();
  assert.match(savedReport, /Download remediation worklist/);
  const htmlLink = /href="([^"]+)">Download report \(HTML\)/.exec(savedReport)?.[1];
  assert.equal(htmlLink, secondLocation + '.html');
  const htmlExport = await fetch(new URL(htmlLink, first.url));
  assert.equal(htmlExport.status, 200);
  assert.equal(htmlExport.headers.get('content-disposition'),
    `attachment; filename="isagentready-report-${ids[1]}.html"`);
  const standalone = await htmlExport.text();
  assert.ok(standalone.includes(ids[1]));
  assert.match(standalone, /Provisional static foundation assessment/);
  assert.match(standalone, /Why this matters.*descriptive title helps readers/);
  assert.match(standalone, /Suggested fix/);
  assert.match(standalone, /Verify after the fix/);
  assert.match(standalone, /Filter findings/);
  assert.match(standalone, /Copy report summary/);
  assert.match(standalone, /Copy evidence/);
  assert.match(standalone, /Copy repair brief/);
  assert.match(standalone, /class="copy-confirmation" aria-hidden="true">Copied/);
  assert.match(standalone, /prefers-reduced-motion: reduce/);
  assert.match(standalone, /script-src &#39;sha256-/);
  assert.match(htmlExport.headers.get('content-security-policy'), /script-src 'sha256-/);
  assert.match(standalone, /<details open>/);
  assert.doesNotMatch(standalone, /href=|src=/);
  const worklist = await fetch(new URL(secondLocation + '/worklist.txt', first.url));
  assert.equal(worklist.status, 200);
  assert.match(worklist.headers.get('content-type'), /^text\/plain/);
  assert.equal(worklist.headers.get('content-disposition'),
    `attachment; filename="isagentready-${ids[1]}-worklist.txt"`);
  const work = await worklist.text();
  assert.match(work, /Scanned: Controlled HTTP fixture/);
  assert.match(work, /document-title \(rule version 1\)/);
  assert.match(work, /Location: head > title/);
  assert.match(work, /Observed: missing-or-empty/);
  assert.match(work, /Why this matters: A descriptive title helps readers/);
  assert.match(work, /Suggested fix: Provide a descriptive title/);
  assert.match(work, /Acceptance check: Rescan and confirm the document head contains a nonempty title/);
  const csvPath = /href="([^"]+)">Download remediation worklist \(CSV\)/.exec(savedReport)?.[1];
  assert.equal(csvPath, secondLocation + '/worklist.csv');
  const csv = await fetch(new URL(csvPath, first.url));
  assert.equal(csv.status, 200);
  assert.equal(csv.headers.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(csv.headers.get('content-disposition'),
    `attachment; filename="isagentready-${ids[1]}-worklist.csv"`);
  assert.match(await csv.text(), /"Page essentials","document-title","1","head > title"/);
  const repairPath = /href="([^"]+)">Download agent repair handoff \(JSON\)/.exec(savedReport)?.[1];
  assert.equal(repairPath, secondLocation + '/repair.json');
  const repairResponse = await fetch(new URL(repairPath, first.url));
  assert.equal(repairResponse.status, 200);
  assert.equal(repairResponse.headers.get('content-type'), 'application/json; charset=utf-8');
  const handoff = await repairResponse.json();
  assert.equal(handoff.schemaVersion, 2);
  assert.match(handoff.baselineSha256, /^[0-9a-f]{64}$/);
  assert.equal(handoff.reportId, ids[1]);
  assert.equal(handoff.target.kind, 'controlled-fixture');
  assert.equal(handoff.workflow.requiresOwnerAuthorization, true);
  assert.equal(handoff.workflow.requiresApprovalBeforePublish, true);
  const title = handoff.tasks.find(({ ruleId }) => ruleId === 'document-title');
  assert.deepEqual(title.evidence, { locator: 'head > title', observation: 'missing-or-empty' });
  assert.match(title.suggestedChange, /Provide a descriptive title/);
  assert.equal(title.verification.expectedStatus, 'pass');
  assert.equal(title.verification.requiresSameRuleVersion, true);
  const verified = await fetch(new URL(location + '.json', first.url));
  const baseline = await verified.json();
  assert.ok(handoff.tasks.every((task) => baseline.findings.some(({ id, version, status }) =>
    id === task.ruleId && version === task.ruleVersion && status === task.verification.expectedStatus)));
  const emptyWorklist = await fetch(new URL(location + '/worklist.txt', first.url));
  assert.match(await emptyWorklist.text(), /No failed static checks in this report/);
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
  const downloadLink = /href="([^"]+)">Download comparison/.exec(html)?.[1];
  const comparisonDownload = new URL(downloadLink?.replace('&amp;', '&'), restarted.url);
  assert.equal(comparisonDownload.pathname, '/compare/download');
  const exported = await fetch(comparisonDownload);
  assert.equal(exported.status, 200);
  assert.equal(exported.headers.get('content-disposition'),
    `attachment; filename="isagentready-comparison-${ids[1]}.html"`);
  assert.match(exported.headers.get('content-type'), /^text\/html/);
  const offline = await exported.text();
  assert.ok(ids.every((id) => offline.includes(id)));
  assert.match(offline, /Verification summary/);
  assert.match(offline, /Copy verification summary/);
  assert.match(offline, /Copy scores and coverage/);
  assert.match(offline, /Copy comparison evidence/);
  assert.match(offline, /Provisional static foundation assessment/);
  assert.match(offline, /Regression/);
  assert.doesNotMatch(offline, /href=|src=/);
  comparisonDownload.searchParams.set('before', '../notes');
  assert.equal((await fetch(comparisonDownload)).status, 400);
  const verificationLink = /href="([^"]+)">Download repair verification/.exec(html)?.[1];
  const verificationUrl = new URL(verificationLink?.replace('&amp;', '&'), restarted.url);
  assert.equal(verificationUrl.pathname, '/compare/verification.json');
  const verification = await fetch(verificationUrl);
  assert.equal(verification.status, 200);
  assert.equal(verification.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(verification.headers.get('content-disposition'),
    `attachment; filename="isagentready-${ids[1]}-verification.json"`);
  const verificationResult = await verification.json();
  assert.equal(verificationResult.baselineReportId, ids[0]);
  assert.equal(verificationResult.rescanReportId, ids[1]);
  assert.ok(verificationResult.regressions.includes('document-title'));
  verificationUrl.search = new URLSearchParams({ before: ids[1], after: ids[0] });
  const repair = await (await fetch(verificationUrl)).json();
  assert.ok(repair.tasks.some(({ ruleId, outcome }) => ruleId === 'document-title' && outcome === 'verified'));
  assert.deepEqual(repair.regressions, []);
  verificationUrl.searchParams.set('before', '../notes');
  assert.equal((await fetch(verificationUrl)).status, 400);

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

test('completed scan page previews suggested fixes and stays available if report data is invalid', async (t) => {
  const id = '00000000-0000-0000-0000-000000000001';
  const report = JSON.parse(await readFile('test/fixtures/regression-negative.json', 'utf8'));
  const finding = report.findings.find(({ status }) => status === 'fail');
  finding.remediation = '<script>alert(1)</script>';
  let reportBytes = Buffer.from(JSON.stringify(report));
  const server = createLocalReportServer({
    fixture: 'test/fixtures/regression-negative.html',
    store: {
      jobs: { status: async () => ({ id, state: 'completed' }) },
      read: async () => reportBytes,
    },
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `http://127.0.0.1:${server.address().port}/scans/${id}`;
  const response = await fetch(address);
  assert.equal(response.status, 200);
  const page = await response.text();
  assert.match(page, /Static HTML summary/);
  assert.match(page, /Provisional static score: 0 · Coverage: 100%/);
  assert.match(page, /Suggested fixes/);
  assert.match(page, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(page, /<script>/);
  assert.match(page, /See 4 more in the full report/);
  assert.match(page, /Open report/);

  reportBytes = Buffer.from('invalid report');
  const fallback = await fetch(address);
  assert.equal(fallback.status, 200);
  const fallbackPage = await fallback.text();
  assert.match(fallbackPage, /report summary is unavailable/);
  assert.match(fallbackPage, /Open report/);
});

test('fixture submission rejects browser capture parameters before queue admission', async (t) => {
  const token = 'local-browser-boundary-test-token';
  const server = createLocalReportServer({ store: { jobs: {} }, apiToken: token });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/v1/scans', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'idempotency-key': 'browser-boundary' },
    body: JSON.stringify({ mode: 'browser', url: 'https://example.invalid/' }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'invalid-scan-request' });
});
