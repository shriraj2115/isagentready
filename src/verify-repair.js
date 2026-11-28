import { readBoundedFile } from './report-file.js';
import { verifyReportIntegrity } from './report-integrity.js';
import { verifyRepairHandoff } from './repair-verification.js';

async function readJson(path) {
  const bytes = await readBoundedFile(path, 256 * 1024);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

try {
  const paths = process.argv.slice(2);
  if (paths.length !== 3) {
    throw new Error('Usage: node src/verify-repair.js <repair.json> <before-report.json> <rescan-report.json>');
  }
  const [handoff, before, after] = await Promise.all(paths.map(readJson));
  verifyReportIntegrity(before);
  verifyReportIntegrity(after);
  const result = verifyRepairHandoff(handoff, before, after);
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  if (result.summary.failing || result.summary.unverified || result.regressions.length) process.exitCode = 2;
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
