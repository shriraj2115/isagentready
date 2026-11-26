import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evaluateRemediation, predictRemediation, trainRemediationModel } from '../src/remediation-model.js';

test('trains reproducibly, validates holdout isolation, and abstains on unseen rules', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-model-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'data.json');
  const output = join(directory, 'candidate.json');
  const feature = { ruleId: 'document-title', ruleVersion: 1 };
  const rows = [0, 1, 2, 3].map((index) => ({
    ...feature, id: String(index), group: String(index), improved: true,
    split: index < 3 ? 'train' : 'holdout',
  }));
  rows.push({ id: 'baseline-negative', group: 'unrelated', ruleId: 'document-language',
    ruleVersion: 1, improved: false, split: 'train' });
  const write = () => writeFile(input, JSON.stringify({ version: 1, source: 'synthetic', rows }));
  const run = (path) => spawnSync(process.execPath, ['src/train-remediation.js', input, path], { encoding: 'utf8' });
  await write();
  const first = run(output);
  assert.equal(first.status, 0, first.stderr);
  const bytes = await readFile(output);
  const artifact = JSON.parse(bytes);
  assert.equal(artifact.status, 'candidate');
  assert.equal(artifact.datasetSource, 'synthetic');
  assert.match(artifact.datasetSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(predictRemediation(artifact.model, feature), { probability: 0.8, support: 3 });
  assert.equal(predictRemediation(artifact.model, { ...feature, ruleVersion: 2 }), null);
  assert.equal(artifact.evaluation.predicted, 1);
  assert.equal(artifact.evaluation.baselineProbability, 4 / 6);
  assert.ok(artifact.evaluation.candidateBrier < artifact.evaluation.baselineBrier);
  const repeat = join(directory, 'repeat.json');
  assert.equal(run(repeat).status, 0);
  assert.deepEqual(await readFile(repeat), bytes);

  const scan = join(directory, 'scan.json');
  const capture = spawnSync(process.execPath, ['src/inspect-file.js',
    'test/fixtures/regression-negative.html', scan], { encoding: 'utf8' });
  assert.equal(capture.status, 0, capture.stderr);
  const original = await readFile(scan);
  const shadow = spawnSync(process.execPath, ['src/shadow-remediation.js', output, scan], { encoding: 'utf8' });
  assert.equal(shadow.status, 0, shadow.stderr);
  const analysis = JSON.parse(shadow.stdout);
  assert.equal(analysis.mode, 'shadow');
  assert.deepEqual(analysis.recommendations, [{ ...feature, probability: 0.8, support: 3 }]);
  assert.equal(analysis.abstained.length, 5);
  assert.deepEqual(await readFile(scan), original);

  rows[3].group = rows[0].group;
  await write();
  const leaked = run(join(directory, 'leaked.json'));
  assert.equal(leaked.status, 1);
  assert.match(leaked.stderr, /groups overlap/);
});

test('benchmarks fallback over all held-out rows without fitting the baseline to holdout', () => {
  const known = { ruleId: 'title', ruleVersion: 1, improved: true };
  const unknown = { ruleId: 'main', ruleVersion: 1, improved: false };
  const other = { ...unknown, ruleId: 'description' };
  const training = [known, known, known, other, other, other];
  const model = trainRemediationModel(training);
  const evaluation = evaluateRemediation(model, [known, unknown], training);
  assert.equal(evaluation.version, 2);
  assert.equal(evaluation.baselineProbability, 0.5);
  assert.equal(evaluation.predicted, 1);
  assert.equal(evaluation.abstained, 1);
  assert.ok(Math.abs(evaluation.candidateWithFallbackBrier - 0.145) < 1e-12);
  assert.equal(evaluation.allBaselineBrier, 0.25);
  const abstained = evaluateRemediation(model, [{ ...unknown, ruleVersion: 2 }], training);
  assert.equal(abstained.candidateBrier, null);
  assert.equal(abstained.candidateWithFallbackBrier, abstained.allBaselineBrier);
  assert.equal(evaluateRemediation(model, [], training).allBaselineBrier, null);
});
