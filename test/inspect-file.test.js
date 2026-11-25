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
  assert.deepEqual(report.findings.map(({ status }) => status), ['pass', 'pass', 'fail', 'not-applicable']);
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
  writeFileSync(fixture, '<!doctype html><title>Fixture title</title>');

  const scan = spawnSync(process.execPath, ['src/scan-controlled-fixture.js', fixture, destination],
    { encoding: 'utf8', timeout: 5000 });
  assert.equal(scan.status, 0, scan.stderr);
  const report = JSON.parse(readFileSync(destination, 'utf8'));
  assert.equal(report.scope, 'single-http-document');
  assert.equal(report.controlledFixture, true);
  assert.match(report.source, /^http:\/\/127\.0\.0\.1:\d+\/fixture$/);
  assert.deepEqual(report.findings.map(({ status }) => status), ['fail', 'pass', 'fail', 'not-applicable']);

  const view = spawnSync(process.execPath, ['src/view-report.js', destination], { encoding: 'utf8' });
  assert.equal(view.status, 0, view.stderr);
  assert.match(view.stdout, /Controlled HTTP fixture/);
  assert.doesNotMatch(view.stdout, /Fixture title/);
});
