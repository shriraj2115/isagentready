import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const run = (script, ...args) =>
  spawnSync(process.execPath, [`src/${script}.js`, ...args], { encoding: 'utf8', timeout: 5000 });

test('compares two saved scans and handles compatibility and rule-version changes', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const html = join(dir, 'page.html');
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  writeFileSync(html, '<html lang="en">');
  const first = run('inspect-file', html, before);
  assert.equal(first.status, 0, first.stderr);
  writeFileSync(html, '<title>New title</title><link rel="canonical" href="/">');
  const second = run('inspect-file', html, after);
  assert.equal(second.status, 0, second.stderr);

  const diff = run('compare-reports', before, after);
  assert.equal(diff.status, 0, diff.stderr);
  assert.deepEqual(JSON.parse(diff.stdout).changes.map(({ id, type }) => [id, type]), [
    ['canonical-declaration', 'applicability-change'],
    ['document-language', 'regression'],
    ['document-title', 'improvement'],
  ]);

  const updated = JSON.parse(readFileSync(after, 'utf8'));
  updated.findings.find(({ id }) => id === 'document-title').version++;
  updated.findings = updated.findings.filter(({ id }) => id !== 'json-ld-syntax');
  writeFileSync(after, JSON.stringify(updated));
  assert.deepEqual(JSON.parse(run('compare-reports', before, after).stdout).changes
    .filter(({ type }) => type === 'rule-set-change'), [
    { id: 'document-title', type: 'rule-set-change', beforeVersion: 1, afterVersion: 2 },
    { id: 'json-ld-syntax', type: 'rule-set-change', beforeVersion: 1, afterVersion: null },
  ]);

  writeFileSync(after, JSON.stringify({ ...updated, scope: 'single-http-document' }));
  assert.match(run('compare-reports', before, after).stderr, /Comparison requires/);
  updated.findings.push(updated.findings[0]);
  writeFileSync(after, JSON.stringify(updated));
  assert.match(run('compare-reports', before, after).stderr, /Invalid or duplicate/);
  assert.equal(run('compare-reports').status, 1);
});

test('compares controlled HTTP reports and refuses worker reports without page identity', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-http-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  const html = 'test/fixtures/static-page.html';
  for (const output of [before, after]) {
    const result = run('scan-controlled-fixture', html, output);
    assert.equal(result.status, 0, result.stderr);
  }
  const result = run('compare-reports', before, after);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).changes, []);

  const report = JSON.parse(readFileSync(after, 'utf8'));
  delete report.controlledFixture;
  writeFileSync(after, JSON.stringify(report));
  const refused = run('compare-reports', before, after);
  assert.equal(refused.status, 1);
  assert.equal(refused.stdout, '');
});

test('verifies controlled HTTP repairs and their reverse across every static rule', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-repair-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const document = join(dir, 'page.html');
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  const scan = (html, output) => {
    writeFileSync(document, html);
    const result = run('scan-controlled-fixture', document, output);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(readFileSync(output, 'utf8'));
  };

  const broken = scan(`<!doctype html><html><head>
    <link rel="canonical" href="">
    <script type="application/ld+json">{</script>
  </head></html>`, before);
  const repaired = scan(`<!doctype html><html lang="en"><head>
    <title>Product documentation</title>
    <meta name="description" content="Find product setup instructions">
    <link rel="canonical" href="/documentation">
    <script type="application/ld+json">{"@type":"WebPage"}</script>
  </head><body><main>Setup instructions</main></body></html>`, after);

  const ruleIds = [
    'canonical-declaration', 'document-language', 'document-title', 'json-ld-syntax', 'main-landmark', 'meta-description',
  ];
  assert.equal(broken.summary.fail, ruleIds.length);
  assert.equal(repaired.summary.pass, ruleIds.length);

  for (const [first, second, type, from, to] of [
    [before, after, 'improvement', 'fail', 'pass'],
    [after, before, 'regression', 'pass', 'fail'],
  ]) {
    const result = run('compare-reports', first, second);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).changes,
      ruleIds.map((id) => ({ id, version: 1, type, from, to })));
  }

  const viewer = run('view-report', after);
  assert.equal(viewer.status, 0, viewer.stderr);
  assert.match(viewer.stdout, /<li>Passed: 6<\/li>/);
  assert.match(viewer.stdout, /<li>Failed: 0<\/li>/);
});

test('reports a changed observation when the status stays failed', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-observation-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const page = join(dir, 'page.html');
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');

  for (const [html, output] of [
    ['<meta name="description" content="">', before],
    ['<meta name="description" content="First"><meta name="description" content="Second">', after],
  ]) {
    writeFileSync(page, html);
    const scan = run('inspect-file', page, output);
    assert.equal(scan.status, 0, scan.stderr);
  }

  const result = run('compare-reports', before, after);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout).changes, [{
    id: 'meta-description', version: 1, type: 'evidence-change', status: 'fail',
    beforeObservation: 'missing-or-empty', afterObservation: 'multiple-declarations',
  }]);

  const older = JSON.parse(readFileSync(before, 'utf8'));
  delete older.findings.find(({ id }) => id === 'meta-description').evidence.observation;
  writeFileSync(before, JSON.stringify(older));
  const legacy = run('compare-reports', before, after);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.deepEqual(JSON.parse(legacy.stdout).changes, []);
});

test('HTML comparison renders all change types, escapes input and shows an empty state', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-compare-html-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  const finding = (id, status, observation = 'initial') => ({ id, status, version: 1, evidence: { observation } });
  const report = (findings) => ({ schemaVersion: 1, scope: 'offline-static-html', findings });
  writeFileSync(before, JSON.stringify(report([
    finding('removed', 'pass'), finding('regression', 'pass'), finding('improvement', 'fail'),
    finding('applicable', 'not-applicable'), finding('<script>', 'fail', '<before>'),
  ])));
  writeFileSync(after, JSON.stringify(report([
    finding('added', 'pass'), finding('regression', 'fail'), finding('improvement', 'pass'),
    finding('applicable', 'pass'), finding('<script>', 'fail', '<after>'),
  ])));
  const output = run('compare-reports', '--html', before, after);
  assert.equal(output.status, 0, output.stderr);
  for (const label of [
    'Rule set change', 'Regression', 'Improvement', 'Applicability change', 'Evidence change',
    '&lt;script&gt;', '&lt;before&gt;', '&lt;after&gt;', '6 changes', 'Version 1', 'Absent',
    'Verified fixed: 1', 'Regressed: 1', 'Still failing: 1', 'Check scope or rule changed: 3',
  ]) assert.ok(output.stdout.includes(label), label);
  assert.doesNotMatch(output.stdout, /<script>/);
  const empty = run('compare-reports', '--html', before, before);
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /Still failing: 2/);
  assert.match(empty.stdout, /No changes detected/);
});

test('regression gate preserves output and distinguishes regressions from invalid inputs', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-regression-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const page = join(dir, 'page.html');
  const before = join(dir, 'before.json');
  const after = join(dir, 'after.json');
  for (const [html, path] of [['<title>Good</title>', before], ['<title></title>', after]]) {
    writeFileSync(page, html);
    const scan = run('inspect-file', page, path);
    assert.equal(scan.status, 0, scan.stderr);
  }
  const ungated = run('compare-reports', before, after);
  const gated = run('compare-reports', '--fail-on-regression', before, after);
  assert.equal(ungated.status, 0);
  assert.equal(gated.status, 2);
  assert.equal(gated.stdout, ungated.stdout);
  const html = run('compare-reports', '--fail-on-regression', '--html', before, after);
  assert.equal(html.status, 2);
  assert.match(html.stdout, /<p>Regression<\/p>/);
  for (const baseline of [before, after]) {
    assert.equal(run('compare-reports', '--fail-on-regression', baseline, before).status, 0);
  }
  writeFileSync(after, '{}');
  const invalid = run('compare-reports', '--fail-on-regression', before, after);
  assert.equal(invalid.status, 1);
  assert.equal(invalid.stdout, '');
});

test('strict baseline gate detects added, removed and revised rules', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-strict-baseline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const baseline = 'test/fixtures/regression-baseline.json';
  const candidate = join(dir, 'candidate.json');
  const report = JSON.parse(readFileSync(baseline, 'utf8'));
  const check = () => run('compare-reports', '--fail-on-change', baseline, candidate);

  writeFileSync(candidate, JSON.stringify(report));
  assert.equal(check().status, 0);
  const [first, second, ...remaining] = report.findings;
  report.findings = [{ ...second, version: 2 }, ...remaining, { ...first, id: 'new-rule' }];
  writeFileSync(candidate, JSON.stringify(report));

  const result = check();
  assert.equal(result.status, 2, result.stderr);
  const ruleChanges = JSON.parse(result.stdout).changes;
  assert.equal(ruleChanges.length, 3);
  assert.ok(ruleChanges.every(({ type }) => type === 'rule-set-change'));
  assert.equal(run('compare-reports', '--fail-on-regression', baseline, candidate).status, 0);
});

test('HTML compares recalculated assessments and distinguishes withheld and legacy scores', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'iar-assessment-compare-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const before = 'test/fixtures/regression-baseline.json';
  const after = join(dir, 'after.json');
  const report = JSON.parse(readFileSync('test/fixtures/regression-negative.json', 'utf8'));
  report.assessment.score = 100;
  report.findings = report.findings.filter(({ id }) => id !== 'document-title');
  writeFileSync(after, JSON.stringify(report));

  const html = run('compare-reports', '--html', before, after);
  assert.equal(html.status, 0, html.stderr);
  assert.match(html.stdout, /Provisional static foundation assessment/);
  assert.match(html.stdout, /Before<\/th><td>100<\/td><td>100% \(6 of 6\)/);
  assert.match(html.stdout, /After<\/th><td>Withheld<\/td><td>83% \(5 of 6\)/);

  delete report.assessment;
  writeFileSync(after, JSON.stringify(report));
  const legacy = run('compare-reports', '--html', before, after);
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.match(legacy.stdout, /After<\/th><td>Unavailable<\/td><td>Unavailable/);
});
