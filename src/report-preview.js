import { assessStaticFindings } from './static-assessment.js';
import { summarizeFindings } from './finding-summary.js';

export function reportPreview(report) {
  if (report?.schemaVersion !== 1 || !Array.isArray(report.findings)) {
    throw new Error('Unsupported report');
  }
  const summary = summarizeFindings(report.findings);
  const examples = report.findings.filter(({ status }) => status === 'fail').slice(0, 2)
    .map(({ id, remediation }) => {
      if (typeof id !== 'string' || typeof remediation !== 'string') throw new Error('Invalid finding');
      return { id, remediation };
    });
  const assessment = report.assessment?.methodology === 'static-foundation-v1'
    ? assessStaticFindings(report.findings) : null;
  return {
    schemaVersion: 1,
    scope: report.scope,
    summary,
    assessment: assessment && {
      methodology: assessment.methodology,
      score: assessment.score,
      coveragePercent: assessment.coveragePercent,
    },
    examples,
    additionalIssueCount: summary.fail - examples.length,
  };
}
