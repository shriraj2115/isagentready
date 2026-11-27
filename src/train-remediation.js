import { saveReport } from './report-file.js';
import { buildRemediationCandidate } from './remediation-candidate.js';

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/train-remediation.js <dataset.json> <candidate.json>');
  }
  const [, , input, output] = process.argv;
  const artifact = await buildRemediationCandidate(input);
  await saveReport(output, JSON.stringify(artifact, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
