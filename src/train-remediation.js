import { createHash } from 'node:crypto';
import { readBoundedFile, saveReport } from './report-file.js';
import { evaluateRemediation, trainRemediationModel } from './remediation-model.js';

function validateDataset(dataset) {
  if (dataset?.version !== 1 || !['synthetic', 'authorized-labeled'].includes(dataset.source) ||
      !Array.isArray(dataset.rows)) throw new Error('Unsupported training dataset');
  const splits = new Map();
  const ids = new Set();
  for (const row of dataset.rows) {
    if (![row?.id, row?.group, row?.ruleId].every((value) => typeof value === 'string' && value.length > 0) ||
        !Number.isSafeInteger(row.ruleVersion) || row.ruleVersion < 1 ||
        typeof row.improved !== 'boolean' || !['train', 'holdout'].includes(row.split) || ids.has(row.id)) {
      throw new Error('Invalid or duplicate training row');
    }
    if (splits.has(row.group) && splits.get(row.group) !== row.split) {
      throw new Error('Training and holdout groups overlap');
    }
    ids.add(row.id);
    splits.set(row.group, row.split);
  }
  const train = dataset.rows.filter(({ split }) => split === 'train');
  const holdout = dataset.rows.filter(({ split }) => split === 'holdout');
  if (!train.length || !holdout.length) throw new Error('Training and holdout rows are required');
  return { train, holdout };
}

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/train-remediation.js <dataset.json> <candidate.json>');
  }
  const [, , input, output] = process.argv;
  const bytes = await readBoundedFile(input, 1024 * 1024);
  const dataset = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const { train, holdout } = validateDataset(dataset);
  const model = trainRemediationModel(train);
  const artifact = {
    schemaVersion: 1,
    status: 'candidate',
    datasetSource: dataset.source,
    datasetSha256: createHash('sha256').update(bytes).digest('hex'),
    trainingRows: train.length,
    model,
    evaluation: evaluateRemediation(model, holdout, train),
  };
  await saveReport(output, JSON.stringify(artifact, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
