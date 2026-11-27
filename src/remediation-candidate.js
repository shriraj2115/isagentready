import { createHash } from 'node:crypto';
import { readBoundedFile } from './report-file.js';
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

export async function buildRemediationCandidate(input) {
  const bytes = await readBoundedFile(input, 1024 * 1024);
  const dataset = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const { train, holdout } = validateDataset(dataset);
  const model = trainRemediationModel(train);
  return {
    schemaVersion: 1,
    status: 'candidate',
    datasetSource: dataset.source,
    datasetSha256: createHash('sha256').update(bytes).digest('hex'),
    trainingRows: train.length,
    model,
    evaluation: evaluateRemediation(model, holdout, train),
  };
}
