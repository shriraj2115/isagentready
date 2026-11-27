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

  const policy = join(directory, 'policy.json');
  await writeFile(policy, JSON.stringify({
    version: 1, minHoldout: 1, minCoverage: 1, minBrierGain: 0.01,
  }));
  const reproduce = () => spawnSync(process.execPath, ['src/review-remediation.js',
    output, policy, input], { encoding: 'utf8' });
  const reviewed = reproduce();
  assert.equal(reviewed.status, 2, reviewed.stderr);
  assert.equal(JSON.parse(reviewed.stdout).reproduction, 'verified');
  artifact.evaluation.candidateWithFallbackBrier = 0;
  await writeFile(output, JSON.stringify(artifact));
  const edited = reproduce();
  assert.equal(edited.status, 1);
  assert.match(edited.stderr, /does not match/);
  await writeFile(output, bytes);
  rows[3].improved = false;
  await write();
  assert.equal(reproduce().status, 1);

  rows[3].improved = true;
  await write();
  const independent = join(directory, 'independent.json');
  const independentRow = { ...rows[3], id: 'fresh-row', group: 'fresh-group' };
  const evaluate = async (row) => {
    await writeFile(independent, JSON.stringify({ version: 1, source: 'synthetic', rows: [row] }));
    return spawnSync(process.execPath, ['src/evaluate-remediation-holdout.js',
      output, input, independent], { encoding: 'utf8' });
  };
  const heldOut = await evaluate(independentRow);
  assert.equal(heldOut.status, 0, heldOut.stderr);
  const metrics = JSON.parse(heldOut.stdout);
  assert.equal(metrics.kind, 'independent-holdout');
  assert.notEqual(metrics.independentSha256, metrics.developmentSha256);
  assert.equal(metrics.evaluation.baselineProbability, 4 / 6);
  assert.equal(metrics.evaluation.predicted, 1);
  for (const overlap of [{ group: rows[0].group }, { group: rows[3].group }, { id: rows[3].id }]) {
    const leakedHoldout = await evaluate({ ...independentRow, ...overlap });
    assert.equal(leakedHoldout.status, 1);
    assert.match(leakedHoldout.stderr, /overlaps development/);
  }
  assert.match((await evaluate({ ...independentRow, split: 'train' })).stderr, /only holdout rows/);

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

test('offline review holds synthetic or weak candidates and rejects contradictory metrics', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-model-review-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, 'candidate.json');
  const policy = join(directory, 'policy.json');
  const artifact = {
    schemaVersion: 1, status: 'candidate', datasetSource: 'authorized-labeled', datasetSha256: '0'.repeat(64),
    evaluation: { version: 2, total: 20, predicted: 18, abstained: 2,
      allBaselineBrier: 0.25, candidateWithFallbackBrier: 0.125 },
  };
  const run = async (candidate, thresholds = { version: 1, minHoldout: 20, minCoverage: 0.9, minBrierGain: 0.125 }) => {
    await writeFile(input, JSON.stringify(candidate));
    await writeFile(policy, JSON.stringify(thresholds));
    return spawnSync(process.execPath, ['src/review-remediation.js', input, policy], { encoding: 'utf8' });
  };
  const pass = await run(artifact);
  assert.equal(pass.status, 0, pass.stderr);
  assert.equal(JSON.parse(pass.stdout).decision, 'meets-offline-thresholds');
  assert.equal(JSON.parse(pass.stdout).reproduction, 'unchecked');
  const held = await run({ ...artifact, datasetSource: 'synthetic',
    evaluation: { ...artifact.evaluation, total: 10, predicted: 0, abstained: 10, candidateWithFallbackBrier: 0.25 } });
  assert.equal(held.status, 2);
  assert.deepEqual(JSON.parse(held.stdout).reasons,
    ['synthetic-data', 'holdout-too-small', 'insufficient-coverage', 'insufficient-baseline-gain']);
  assert.equal((await run({ ...artifact, evaluation: { ...artifact.evaluation, abstained: 0 } })).status, 1);
  assert.equal((await run({ ...artifact, datasetSha256: 'invalid' })).status, 1);
  assert.equal((await run(artifact, { version: 1 })).status, 1);
});

test('refreshes reviewed training rows and changes the next candidate without moving the holdout', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-refresh-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const [development, batch, refreshed, candidate] = ['development', 'batch', 'refreshed', 'candidate']
    .map((name) => join(directory, name + '.json'));
  const feature = { ruleId: 'document-title', ruleVersion: 1 };
  const rows = [0, 1, 2, 3].map((index) => ({
    ...feature, id: String(index), group: String(index), improved: true,
    split: index < 3 ? 'train' : 'holdout',
  }));
  const write = (path, data) => writeFile(path, JSON.stringify({ version: 1, source: 'synthetic', rows: data }));
  await write(development, rows);
  const newRow = { ...rows[0], id: 'fresh', group: 'fresh', improved: false };
  const run = (...paths) => spawnSync(process.execPath, ['src/refresh-remediation-data.js',
    ...paths], { encoding: 'utf8' });

  await write(batch, [newRow]);
  const refresh = run(development, batch, refreshed);
  assert.equal(refresh.status, 0, refresh.stderr);
  const snapshot = JSON.parse(await readFile(refreshed, 'utf8'));
  assert.deepEqual(snapshot.rows.filter(({ split }) => split === 'holdout'), [rows[3]]);
  assert.match(snapshot.lineage.batchSha256, /^[a-f0-9]{64}$/);
  const train = spawnSync(process.execPath, ['src/train-remediation.js', refreshed, candidate],
    { encoding: 'utf8' });
  assert.equal(train.status, 0, train.stderr);
  const trained = JSON.parse(await readFile(candidate, 'utf8'));
  assert.deepEqual(predictRemediation(trained.model, feature), { probability: 4 / 6, support: 4 });

  assert.match(run(refreshed, batch, join(directory, 'duplicate.json')).stderr, /duplicate training row/);
  await write(batch, [{ ...newRow, group: rows[3].group }]);
  assert.match(run(development, batch, join(directory, 'overlap.json')).stderr, /groups overlap/);
  await write(batch, [{ ...newRow, split: 'holdout' }]);
  assert.match(run(development, batch, join(directory, 'bad-split.json')).stderr, /only training rows/);
});
