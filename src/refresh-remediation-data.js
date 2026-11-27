import { loadRemediationDataset, validateRemediationDataset } from './remediation-candidate.js';
import { saveReport } from './report-file.js';

try {
  if (process.argv.length !== 5) {
    throw new Error('Usage: node src/refresh-remediation-data.js <development.json> <training-batch.json> <refreshed.json>');
  }
  const [previousPath, batchPath, output] = process.argv.slice(2);
  const [previous, batch] = await Promise.all([
    loadRemediationDataset(previousPath),
    loadRemediationDataset(batchPath, { trainingBatch: true }),
  ]);
  if (previous.source !== batch.source) throw new Error('Refresh batch provenance must match the development dataset');

  const rows = [...previous.train, ...batch.train, ...previous.holdout].map(
    ({ id, group, ruleId, ruleVersion, improved, split }) => ({ id, group, ruleId, ruleVersion, improved, split }),
  );
  const refreshed = {
    version: 1,
    source: previous.source,
    lineage: { previousSha256: previous.sha256, batchSha256: batch.sha256 },
    rows,
  };
  validateRemediationDataset(refreshed);
  const json = JSON.stringify(refreshed, null, 2) + '\n';
  if (Buffer.byteLength(json) > 1024 * 1024) throw new Error('Refreshed dataset exceeds the training byte limit');
  await saveReport(output, json);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
