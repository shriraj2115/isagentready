import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { reportRepairHandoff } from '../src/report-worklist.js';

test('checks repair tasks against rescans and refuses unsupported evidence changes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-repair-verify-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const negative = 'test/fixtures/regression-negative.json';
  const positive = 'test/fixtures/regression-baseline.json';
  const [before, after] = await Promise.all([negative, positive].map(async (path) => JSON.parse(await readFile(path))));
  const handoff = reportRepairHandoff(before, 'fixture-baseline');
  const handoffPath = join(directory, 'repair.json');
  await writeFile(handoffPath, JSON.stringify(handoff));
  const run = (path, baseline = negative) => spawnSync(process.execPath, ['src/verify-repair.js', handoffPath, baseline, path], {
    encoding: 'utf8', timeout: 5000,
  });

  const clean = run(positive);
  assert.equal(clean.status, 0, clean.stderr);
  const cleanResult = JSON.parse(clean.stdout);
  assert.equal(cleanResult.baselineMatch, 'content-digest');
  assert.deepEqual(cleanResult.summary, { verified: 6, failing: 0, unverified: 0 });

  const unrelated = join(directory, 'unrelated.json');
  await writeFile(unrelated, JSON.stringify({ ...before, scanLabel: 'another document' }));
  const mismatch = run(positive, unrelated);
  assert.equal(mismatch.status, 1);
  assert.match(mismatch.stderr, /does not match the repair handoff baseline/);

  const language = after.findings.find(({ id }) => id === 'document-language');
  language.status = 'fail';
  after.findings.find(({ id }) => id === 'document-title').version++;
  after.findings.find(({ id }) => id === 'canonical-declaration').status = 'not-applicable';
  after.findings = after.findings.filter(({ id }) => id !== 'meta-description');
  const mixedPath = join(directory, 'mixed.json');
  await writeFile(mixedPath, JSON.stringify(after));
  const mixed = run(mixedPath);
  assert.equal(mixed.status, 2, mixed.stderr);
  const result = JSON.parse(mixed.stdout);
  assert.deepEqual(result.summary, { verified: 2, failing: 1, unverified: 3 });
  assert.deepEqual(result.tasks.filter(({ reason }) => reason).map(({ reason }) => reason).sort(),
    ['rule-missing', 'rule-no-longer-applicable', 'rule-version-changed']);

  const { baselineSha256, ...legacy } = handoff;
  assert.match(baselineSha256, /^[0-9a-f]{64}$/);
  await writeFile(handoffPath, JSON.stringify({ ...legacy, schemaVersion: 1 }));
  const legacyResult = run(positive);
  assert.equal(legacyResult.status, 0, legacyResult.stderr);
  assert.equal(JSON.parse(legacyResult.stdout).baselineMatch, 'failed-rules-only');

  handoff.tasks.push(handoff.tasks[0]);
  await writeFile(handoffPath, JSON.stringify(handoff));
  const invalid = run(positive);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /distinct failed rule/);
});
