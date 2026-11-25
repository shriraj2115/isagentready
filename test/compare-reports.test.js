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
