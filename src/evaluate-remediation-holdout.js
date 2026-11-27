import { isDeepStrictEqual } from 'node:util';
import { candidateFromDataset, loadRemediationDataset } from './remediation-candidate.js';
import { evaluateRemediation } from './remediation-model.js';
import { readBoundedFile } from './report-file.js';

try {
  if (process.argv.length !== 5) {
    throw new Error('Usage: node src/evaluate-remediation-holdout.js <candidate.json> <development.json> <independent.json>');
  }
  const [candidatePath, developmentPath, independentPath] = process.argv.slice(2);
  const [bytes, development, independent] = await Promise.all([
    readBoundedFile(candidatePath, 1024 * 1024),
    loadRemediationDataset(developmentPath),
    loadRemediationDataset(independentPath, { holdoutOnly: true }),
  ]);
  const candidate = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const reproduced = candidateFromDataset(development);
  if (!isDeepStrictEqual(candidate, reproduced)) throw new Error('Candidate does not match its development dataset');

  const developmentRows = [...development.train, ...development.holdout];
  const groups = new Set(developmentRows.map(({ group }) => group));
  const ids = new Set(developmentRows.map(({ id }) => id));
  if (independent.holdout.some(({ group, id }) => groups.has(group) || ids.has(id))) {
    throw new Error('Independent holdout overlaps development groups or rows');
  }
  const evaluation = evaluateRemediation(reproduced.model, independent.holdout, development.train);
  process.stdout.write(JSON.stringify({
    schemaVersion: 1,
    kind: 'independent-holdout',
    developmentSha256: development.sha256,
    independentSha256: independent.sha256,
    independentSource: independent.source,
    evaluation,
  }, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
