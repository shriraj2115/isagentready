import { assessStaticFindings } from './static-assessment.js';
import { summarizeFindings } from './finding-summary.js';
import { escapeHtml, reportPage } from './report-html.js';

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

export function renderLockedReportPreview(preview) {
  const assessment = preview.assessment?.score == null ? 'Readiness score unavailable.'
    : `Score ${preview.assessment.score}/100 · Coverage ${preview.assessment.coveragePercent}%`;
  const scope = preview.scope === 'single-http-document' ? 'Single HTTP document' : 'Local HTML file';
  const examples = preview.examples.map(({ id, remediation }) =>
    `<article><h2>${escapeHtml(id)}</h2><p>${escapeHtml(remediation)}</p></article>`).join('\n');
  const more = preview.additionalIssueCount ? `<p>Additional issues: ${preview.additionalIssueCount}</p>` : '';
  return reportPage('IsAgentReady report preview', `<h1>Report preview</h1>
<p>${scope} · ${assessment}</p>
<p>Full report locked.</p>
${examples}
${more}
<p><a href="/">Back to scanner</a></p>`);
}
