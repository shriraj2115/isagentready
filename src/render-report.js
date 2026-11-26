import { verificationStep } from './finding-guidance.js';
import { assessStaticFindings } from './static-assessment.js';
import { escapeHtml, reportPage } from './report-html.js';
import { summarizeFindings } from './finding-summary.js';

const blockerLabels = {
  'unsupported-version': 'Unsupported rule version',
  'duplicate-evidence': 'Duplicate evidence',
  'missing-evidence': 'Missing evidence',
  'unevaluated-status': 'Rule has no usable result',
};

export function renderReport(report, { downloadUrl } = {}) {
  const scopes = new Map([
    ['offline-static-html', 'Local HTML file'],
    ['single-http-document', 'Single HTTP document'],
  ]);
  if (report?.schemaVersion !== 1 || !scopes.has(report.scope) || !Array.isArray(report.findings)) {
    throw new Error('Unsupported report format');
  }
  const findings = report.findings.map((finding) => {
    const fields = [finding?.id, finding?.status, finding?.evidence?.locator, finding?.remediation];
    if (!fields.every((field) => typeof field === 'string')) throw new Error('Invalid finding');
    const [id, status, locator, remediation] = fields.map(escapeHtml);
    const observation = finding.evidence.observation;
    if (observation !== undefined && typeof observation !== 'string') throw new Error('Invalid observation');
    const detail = observation ? `<p>Observation: ${escapeHtml(observation)}</p>` : '';
    if (finding.verification !== undefined && typeof finding.verification !== 'string') {
      throw new Error('Invalid verification guidance');
    }
    const step = finding.status === 'fail'
      ? finding.verification ?? verificationStep(finding) : undefined;
    const guidance = step ? `<p><strong>Suggested fix</strong> ${remediation}</p>
<p><strong>Verify after the fix</strong> ${escapeHtml(step)}</p>` : `<p>${remediation}</p>`;
    return `<article><h2>${id}</h2><p>${status} · <code>${locator}</code></p>${detail}${guidance}</article>`;
  });
  const counts = summarizeFindings(report.findings);
  const assessment = report.assessment?.methodology === 'static-foundation-v1'
    ? assessStaticFindings(report.findings) : null;
  const score = assessment?.score ?? 'Withheld';
  const blockers = assessment?.blockers?.map(({ id, reason }) =>
    `<li><code>${escapeHtml(id)}</code> · ${blockerLabels[reason]}</li>`);
  const withheld = blockers ? `<p>Scoring requires usable evidence for every applicable rule.</p>
<ul aria-label="Reasons the score was withheld">${blockers.join('')}</ul>` : '';
  const assessmentSection = assessment ? `<section aria-labelledby="assessment">
<h2 id="assessment">Provisional static foundation assessment</h2>
<p>Score: ${score} · Coverage: ${assessment.coveragePercent}%</p>
${withheld}
<p>Based on six static HTML checks. Rendered behavior and agent tasks are outside this scope.</p>
</section>` : '';
  return reportPage('IsAgentReady report', `<h1>IsAgentReady report</h1>
${downloadUrl ? `<p><a href="${escapeHtml(downloadUrl)}">Download JSON report</a></p>` : ''}
<p>${report.controlledFixture === true ? 'Controlled HTTP fixture' : scopes.get(report.scope)} · ${findings.length} findings</p>
${assessmentSection}
<ul aria-label="Finding summary">
<li>Passed: ${counts['pass']}</li>
<li>Failed: ${counts['fail']}</li>
<li>Not applicable: ${counts['not-applicable']}</li>
</ul>
${findings.join('\n')}
`);
}
