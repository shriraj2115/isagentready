import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.deepEqual(report.findings.map(({ status }) => status), ['pass', 'pass']);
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
