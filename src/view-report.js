import { assessStaticFindings } from './static-assessment.js';
import { escapeHtml, reportPage } from './report-html.js';
import { summarizeFindings } from './finding-summary.js';
import { readBoundedFile } from './report-file.js';

function render(report) {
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
    return `<article><h2>${id}</h2><p>${status} · <code>${locator}</code></p>${detail}<p>${remediation}</p></article>`;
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

try {
  if (process.argv.length !== 3) throw new Error('Usage: node src/view-report.js <report.json>');
  const input = await readBoundedFile(process.argv[2], 256 * 1024);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input));
  process.stdout.write(render(report));
} catch {
  process.stderr.write('Could not open report. Supply a valid version 1 report file.\n');
  process.exitCode = 1;
}
