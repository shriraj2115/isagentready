import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { MAX_DOCUMENT_BYTES } from '../src/static-evidence.js';

function inspect(path) {
  return spawnSync(process.execPath, ['src/inspect-file.js', path], { encoding: 'utf8' });
}

test('generates an offline evidence report from a controlled HTML fixture', () => {
  const result = inspect('test/fixtures/static-page.html');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.scope, 'offline-static-html');
  assert.deepEqual(report.findings.map(({ status }) => status), ['pass', 'pass', 'fail', 'not-applicable', 'not-applicable', 'pass']);
  assert.equal(result.stdout.includes('Fixture title'), false);
});

test('rejects excessive input and invalid UTF-8 without producing a report', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'document.html');
  for (const input of [Buffer.alloc(MAX_DOCUMENT_BYTES + 1), Buffer.from([0xff])]) {
    writeFileSync(path, input);
    const result = inspect(path);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
  }
});

test('saves and reopens a report and preserves an existing destination', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const destination = join(directory, 'report.json');
  const save = () => spawnSync(process.execPath, [
    'src/inspect-file.js', 'test/fixtures/static-page.html', destination,
  ], { encoding: 'utf8' });
  const first = save();
  assert.equal(first.status, 0, first.stderr);
  const original = readFileSync(destination, 'utf8');
  assert.equal(save().status, 1);
  assert.equal(readFileSync(destination, 'utf8'), original);

  const view = () => spawnSync(process.execPath, ['src/view-report.js', destination], { encoding: 'utf8' });
  const rendered = view();
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.match(rendered.stdout, /document-language/);

  const report = JSON.parse(original);
  delete report.summary;
  delete report.assessment;
  writeFileSync(destination, JSON.stringify(report));
  const legacy = view();
  assert.equal(legacy.status, 0, legacy.stderr);
  assert.match(legacy.stdout, /<li>Passed: 3<\/li>/);
  assert.doesNotMatch(legacy.stdout, /Provisional static foundation assessment/);
  report.findings[0].remediation = '<script>alert(1)</script>';
  writeFileSync(destination, JSON.stringify(report));
  const escaped = view();
  assert.equal(escaped.status, 0, escaped.stderr);
  assert.match(escaped.stdout, /&lt;script&gt;/);
  assert.doesNotMatch(escaped.stdout, /<script>/);

  writeFileSync(destination, '{');
  const malformed = view();
  assert.equal(malformed.status, 1);
  assert.equal(malformed.stdout, '');
});

test('scans a controlled HTTP fixture, saves the report and renders its provenance', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-http-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = join(directory, 'fixture.html');
  const destination = join(directory, 'report.json');
  writeFileSync(fixture, '<!doctype html><title>Fixture title</title><script type="application/ld+json">{</script>');

  const scan = spawnSync(process.execPath, ['src/scan-controlled-fixture.js', fixture, destination],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(scan.status, 0, scan.stderr);
  const report = JSON.parse(readFileSync(destination, 'utf8'));
  assert.equal(report.scope, 'single-http-document');
  assert.equal(report.controlledFixture, true);
  assert.deepEqual(report.summary, { version: 1, pass: 1, fail: 4, 'not-applicable': 1 });
  assert.match(report.source, /^http:\/\/127\.0\.0\.1:\d+\/fixture$/);
  assert.deepEqual(report.findings.map(({ status }) => status), ['fail', 'pass', 'fail', 'not-applicable', 'fail', 'fail']);

  const view = spawnSync(process.execPath, ['src/view-report.js', destination], { encoding: 'utf8' });
  assert.equal(view.status, 0, view.stderr);
  assert.match(view.stdout, /Controlled HTTP fixture/);
  assert.match(view.stdout, /Score: 20 · Coverage: 100%/);
  assert.match(view.stdout, /<li>Passed: 1<\/li>/);
  assert.match(view.stdout, /<li>Failed: 4<\/li>/);
  assert.match(view.stdout, /<li>Not applicable: 1<\/li>/);
  assert.match(view.stdout, /data-status="fail"><details open>\s*<summary><span class="finding-status">Needs a fix<\/span> document-language<\/summary>/);
  assert.match(view.stdout, /data-status="pass"><details>\s*<summary><span class="finding-status">Passed<\/span> document-title<\/summary>/);
  assert.match(view.stdout, /data-status="not-applicable"><details>\s*<summary><span class="finding-status">Not applicable<\/span> canonical-declaration<\/summary>/);
  assert.match(view.stdout, /Observation: missing-or-empty/);
  assert.match(view.stdout, /Observation: invalid-json/);
  assert.doesNotMatch(view.stdout, /Fixture title/);
});

test('viewer rejects unsupported versions and malformed finding fields', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-view-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'report.json');
  const base = { schemaVersion: 1, scope: 'offline-static-html', findings: [] };
  for (const report of [
    { ...base, schemaVersion: 2 },
    { ...base, scope: 'unknown' },
    { ...base, findings: null },
    { ...base, findings: [null] },
    { ...base, findings: [{ id: 'rule', status: 'unknown', evidence: { locator: 'head' }, remediation: 'fix' }] },
    { ...base, findings: [{ id: 'rule', status: 'fail', evidence: { locator: 'head', observation: 1 }, remediation: 'fix' }] },
  ]) {
    writeFileSync(path, JSON.stringify(report));
    const output = spawnSync(process.execPath, ['src/view-report.js', path], { encoding: 'utf8' });
    assert.equal(output.status, 1, JSON.stringify(report));
    assert.equal(output.stdout, '');
  }
});

test('viewer withholds a saved score when report evidence has mixed rule versions', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-score-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'report.json');
  const captured = inspect('test/fixtures/regression-baseline.html');
  assert.equal(captured.status, 0, captured.stderr);
  const report = JSON.parse(captured.stdout);
  assert.equal(report.assessment.score, 100);
  report.findings.push({ ...report.findings[0], version: 2 });
  writeFileSync(path, JSON.stringify(report));
  const view = spawnSync(process.execPath, ['src/view-report.js', path], { encoding: 'utf8' });
  assert.equal(view.status, 0, view.stderr);
  assert.match(view.stdout, /Score: Withheld · Coverage: 83%/);
  assert.match(view.stdout, /<code>document-language<\/code> · Duplicate evidence/);
});

test('failed findings show verification steps in the generated report', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'isagentready-guidance-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'report.json');
  const capture = inspect('test/fixtures/regression-negative.html');
  assert.equal(capture.status, 0, capture.stderr);
  writeFileSync(path, capture.stdout);
  const view = spawnSync(process.execPath, ['src/view-report.js', path], { encoding: 'utf8' });
  assert.equal(view.status, 0, view.stderr);
  assert.equal([...view.stdout.matchAll(/Verify after the fix/g)].length, 6);
  assert.match(view.stdout, /Check the destination separately/);
  const report = JSON.parse(capture.stdout);
  assert.ok(report.findings.every(({ verification }) => typeof verification === 'string'));
  for (const finding of report.findings) delete finding.verification;
  report.findings[0].version = 2;
  writeFileSync(path, JSON.stringify(report));
  const revised = spawnSync(process.execPath, ['src/view-report.js', path], { encoding: 'utf8' });
  assert.equal(revised.status, 0, revised.stderr);
  assert.equal([...revised.stdout.matchAll(/Verify after the fix/g)].length, 5);

  report.findings[0].verification = '<script>unsafe</script>';
  writeFileSync(path, JSON.stringify(report));
  const escaped = spawnSync(process.execPath, ['src/view-report.js', path], { encoding: 'utf8' });
  assert.equal(escaped.status, 0, escaped.stderr);
  assert.match(escaped.stdout, /&lt;script&gt;unsafe/);
  assert.doesNotMatch(escaped.stdout, /<script>/);
});
