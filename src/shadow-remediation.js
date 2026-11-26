import { readBoundedFile } from './report-file.js';
import { verifyReportIntegrity } from './report-integrity.js';
import { predictRemediation } from './remediation-model.js';

async function readJson(path) {
  const bytes = await readBoundedFile(path, 1024 * 1024);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/shadow-remediation.js <candidate.json> <scan-report.json>');
  }
  const [candidate, report] = await Promise.all(process.argv.slice(2).map(readJson));
  if (candidate?.schemaVersion !== 1 || candidate.status !== 'candidate' ||
      !candidate.model || report?.schemaVersion !== 1 || !Array.isArray(report.findings)) {
    throw new Error('Unsupported candidate or scan report');
  }
  verifyReportIntegrity(report);
  const recommendations = [];
  const abstained = [];
  for (const finding of report.findings) {
    if (finding.status !== 'fail') continue;
    const feature = { ruleId: finding.id, ruleVersion: finding.version };
    const prediction = predictRemediation(candidate.model, feature);
    if (prediction) recommendations.push({ ...feature, ...prediction });
    else abstained.push(feature);
  }
  recommendations.sort((left, right) => right.probability - left.probability ||
    left.ruleId.localeCompare(right.ruleId));
  process.stdout.write(JSON.stringify({
    schemaVersion: 1, mode: 'shadow', datasetSha256: candidate.datasetSha256,
    scope: report.scope, recommendations, abstained,
  }, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
