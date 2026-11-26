import { assessStaticFindings } from './static-assessment.js';
import { escapeHtml, reportPage } from './report-html.js';
import { summarizeFindings } from './finding-summary.js';

const verificationSteps = new Map([
  ['document-language', 'Rescan and confirm the HTML language declaration is present. Check that it matches the page language.'],
  ['document-title', 'Rescan and confirm the document head contains a nonempty title. Check that it describes the page.'],
  ['meta-description', 'Rescan and confirm exactly one nonempty meta description remains.'],
  ['canonical-declaration', 'Rescan and confirm a single nonempty canonical declaration. Check the destination separately.'],
  ['json-ld-syntax', 'Rescan and confirm each JSON-LD block parses with an object or array at the top level. Validate the vocabulary separately.'],
  ['main-landmark', 'Rescan and confirm one main region is declared. Verify its rendered accessibility in a browser.'],
]);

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
    const step = finding.status === 'fail' && finding.version === 1
      ? verificationSteps.get(finding.id) : undefined;
    const guidance = step ? `<p><strong>Suggested fix</strong> ${remediation}</p>
<p><strong>Verify after the fix</strong> ${escapeHtml(step)}</p>` : `<p>${remediation}</p>`;
    return `<article><h2>${id}</h2><p>${status} · <code>${locator}</code></p>${detail}${guidance}</article>`;
  });
  const counts = summarizeFindings(report.findings);
  const assessment = report.assessment?.methodology === 'static-foundation-v1'
    ? assessStaticFindings(report.findings) : null;
  const score = assessment?.score ?? 'Withheld';
  const assessmentSection = assessment ? `<section aria-labelledby="assessment">
<h2 id="assessment">Provisional static foundation assessment</h2>
<p>Score: ${score} · Coverage: ${assessment.coveragePercent}%</p>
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
