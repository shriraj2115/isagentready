import { findingRationale, verificationStep } from './finding-guidance.js';
import { assessStaticFindings } from './static-assessment.js';
import { escapeHtml, reportCopyButton, reportFilters, reportPage } from './report-html.js';
import { summarizeFindings } from './finding-summary.js';

const statusLabels = { pass: 'Passed', fail: 'Needs a fix', 'not-applicable': 'Not applicable' };

const blockerLabels = {
  'unsupported-version': 'Unsupported rule version',
  'duplicate-evidence': 'Duplicate evidence',
  'missing-evidence': 'Missing evidence',
  'unevaluated-status': 'Rule has no usable result',
};

function discoveryPanel(discovery) {
  if (discovery?.version !== 1) return '';
  const signals = [
    ['feeds', 'RSS or Atom feeds', 'A feed reader can look here for published entries.'],
    ['json', 'JSON or JSON-LD alternatives', 'A client can request a structured representation of the page.'],
    ['markdown', 'Markdown alternatives', 'A text-based reader can request a Markdown representation.'],
    ['languages', 'Language alternatives', 'A client can discover a link labeled for another language or locale.'],
  ];
  if (!signals.every(([key]) => Number.isSafeInteger(discovery[key]) && discovery[key] >= 0)) return '';
  const rows = signals.map(([key, label, meaning]) =>
    `<dt><strong>${label}</strong> · ${discovery[key]} declared</dt><dd>${meaning}</dd>`).join('');
  const brief = signals.map(([key, label]) => label + ': ' + discovery[key] + ' declared').join('\n');
  return `<section class="panel" aria-labelledby="discovery"><h2 id="discovery">What can a machine reader discover?</h2>
<p>Counts come from alternate links in the HTML head. A single link can serve multiple purposes. These optional declarations are outside the foundation score.</p>
<dl>${rows}</dl><details><summary>How to verify these signals</summary>
<p>Inspect <code>head &gt; link[rel~="alternate"]</code>. Open each intended destination and check its response type, content and language against the declaration. This scan reads the markup only.</p></details>
<div class="copy-actions">${reportCopyButton('Copy discovery evidence', brief + '\nSource: alternate links in the HTML head. Destination content unverified.')}</div></section>`;
}

function pricingJourneyPanel(journey) {
  if (journey?.version !== 1) return '';
  const navigation = {
    'missing-link': 'The reader could not find a supported pricing link label.',
    'ambiguous-links': 'Multiple pricing destinations matched. The reader stopped before choosing one.',
    'destination-outside-capture': 'The link was found. Its destination was unavailable in this capture.',
    'destination-read': 'The reader followed a pricing link and read the captured destination.',
  };
  const outcomes = { success: 'Matched the supplied price and currency', mismatch: 'Returned a different price or currency',
    ambiguous: 'Found conflicting values', missing: 'Could not extract a supported price' };
  const result = journey.retrieval;
  const lines = [navigation[journey.navigation],
    `Matching destinations: ${journey.candidates} · Documents read: ${journey.documentsRead} · Navigation steps completed: ${journey.navigationSteps}`];
  if (result) lines.push('Page text: ' + outcomes[result.text], 'Product offer in JSON-LD: ' + outcomes[result.structured],
    'Agreement between readers: ' + result.agreement);
  return `<section class="panel"><h2>Can a reader find the pricing page and retrieve the right price?</h2>
<p>Offline replay of supplied pages using a deterministic link reader. The expected answer comes from the capture author.</p>
${lines.map(line => '<p>' + escapeHtml(line) + '</p>').join('')}
${reportCopyButton('Copy task evidence', lines.join('\n'))}</section>`;
}

export function renderReport(report, { reportId, downloadUrl, worklistUrl, worklistCsvUrl, repairHandoffUrl, htmlDownloadUrl, sampleComparisonUrl, orderDemo } = {}) {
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
    const rationale = findingRationale(finding);
    const context = rationale ? `<p><strong>Why this matters</strong> ${escapeHtml(rationale)}</p>` : '';
    const guidance = step ? `<p><strong>Suggested fix</strong> ${remediation}</p>
<p><strong>Verify after the fix</strong> ${escapeHtml(step)}</p>` : `<p>${remediation}</p>`;
    const evidenceText = [finding.id, 'Evidence location: ' + finding.evidence.locator,
      ...(observation ? ['Observation: ' + observation] : [])].join('\n');
    const repairText = [evidenceText, ...(rationale ? ['Why this matters: ' + rationale] : []),
      'Suggested fix: ' + finding.remediation, ...(step ? ['Acceptance check: ' + step] : [])].join('\n');
    return `<article data-status="${status}"><details${finding.status === 'fail' ? ' open' : ''}>
<summary><span class="finding-status">${statusLabels[finding.status]}</span> ${id}</summary>
<p>Evidence location <code>${locator}</code></p>${detail}${context}${guidance}
<div class="copy-actions">${reportCopyButton('Copy evidence', evidenceText)}
${finding.status === 'fail' ? reportCopyButton('Copy repair brief', repairText) : ''}</div>
</details></article>`;
  });
  const counts = summarizeFindings(report.findings);
  const assessment = report.assessment?.methodology === 'static-foundation-v1'
    ? assessStaticFindings(report.findings) : null;
  const score = assessment?.score ?? 'Withheld';
  const blockers = assessment?.blockers?.map(({ id, reason }) =>
    `<li><code>${escapeHtml(id)}</code> · ${blockerLabels[reason]}</li>`);
  const withheld = blockers ? `<p>Scoring requires usable evidence for every applicable rule.</p>
<ul aria-label="Reasons the score was withheld">${blockers.join('')}</ul>` : '';
  const assessmentSection = assessment ? `<section class="panel" aria-labelledby="assessment">
<h2 id="assessment">Provisional static foundation assessment</h2>
<p>Score: ${score} · Coverage: ${assessment.coveragePercent}%</p>
${withheld}
<p>Based on six static HTML checks. Rendered behavior and agent tasks are outside this scope.</p>
</section>` : '';
  const filters = Object.entries(statusLabels).filter(([status]) => counts[status]);
  const downloads = htmlDownloadUrl || downloadUrl || repairHandoffUrl || worklistCsvUrl || worklistUrl;
  return reportPage('IsAgentReady report', `<header class="report-header">
<p class="report-brand">IsAgentReady</p><h1>${sampleComparisonUrl ? 'Sample readiness report' : 'Readiness report'}</h1>
<p>${report.controlledFixture === true ? 'Controlled HTTP fixture' : scopes.get(report.scope)} · ${findings.length} findings</p>
</header>
${downloads || sampleComparisonUrl ? `<nav class="report-index" aria-label="Report sections"><a href="#overview">Summary</a><a href="#journey-coverage">Customer journeys</a><a href="#findings">Findings &amp; repairs</a></nav>` : ''}
<section class="panel" id="overview"><h2>Executive summary</h2>
<div class="metric-grid"><div><strong>${counts.fail}</strong>Checks needing repair</div><div><strong>${counts.pass}</strong>Checks passed</div><div><strong>${counts['not-applicable']}</strong>Outside applicability</div></div>
<p>${counts.fail ? 'Start with the failed checks in Findings. Each includes evidence and a way to verify the repair.' : 'Review the evidence and confirm the customer journeys that matter for this site.'}</p></section>
<section class="panel" id="journey-coverage"><h2>Customer journey coverage</h2>
<p>Interactive completion on the assessed page is untested. Select a journey to see what an end-to-end assessment needs to establish.</p>
${[
  ['Shopping and checkout', 'Find a product, open its options, recover from an invalid selection, preserve the variant in the cart, review totals and receive one confirmation after an authorized test order.'],
  ['Booking and scheduling', 'Find an available slot in the intended timezone, select it, recover from a slot conflict and verify the confirmed appointment details.'],
  ['Quotes and lead forms', 'Open the form, identify required fields, recover from validation errors and verify receipt of the intended request.'],
  ['Account and support', 'Locate support, navigate a sign-in or consent boundary, resume the intended workflow and identify a case receipt in an authorized test account.']
].map(([title, text]) => `<details class="journey-row"><summary>${title}</summary><p>${text}</p></details>`).join('')}
</section>
${orderDemo ? `<section class="panel journey-proof"><p class="proof-label">Separate benchmark · Controlled storefront</p>
<h2>Can a browser reader complete a demo order?</h2><p>Recorded Chromium run using named controls and keyboard input on an offline test store.</p>
<ol>${orderDemo.steps.map(step => '<li>' + escapeHtml(step) + '</li>').join('')}</ol>
<p>Payment processing, inventory reservation and backend duplicate-order handling remain untested.</p></section>` : ''}
${assessmentSection}
${pricingJourneyPanel(report.pricingJourney)}
${discoveryPanel(report.discovery)}
${report.supplementalChecks?.length ? `<section class="panel"><h2>Additional static observations</h2><p>These checks sit outside the provisional foundation score.</p>
${report.supplementalChecks.map(check => `<details class="journey-row"><summary>${escapeHtml(check.title)} · ${escapeHtml(check.observation)}</summary>
<p>${escapeHtml(check.guidance)}</p><p>Evidence location <code>${escapeHtml(check.locator)}</code></p></details>`).join('')}</section>` : ''}
${sampleComparisonUrl ? `<section class="panel" aria-labelledby="sample-rescan">
<h2 id="sample-rescan">See what the rescan verified</h2>
<p>This sample uses two versions of a controlled page.</p>
<a href="${escapeHtml(sampleComparisonUrl)}">View before-and-after results</a>
</section>` : ''}
${downloads ? `<details class="panel report-downloads"><summary>Report downloads</summary>
${htmlDownloadUrl ? `<p><a href="${escapeHtml(htmlDownloadUrl)}">Download report (HTML)</a></p>` : ''}
${downloadUrl ? `<p><a href="${escapeHtml(downloadUrl)}">Download JSON report</a></p>` : ''}
${repairHandoffUrl ? `<p><a href="${escapeHtml(repairHandoffUrl)}">Download agent repair handoff (JSON)</a></p>` : ''}
${worklistCsvUrl ? `<p><a href="${escapeHtml(worklistCsvUrl)}">Download remediation worklist (CSV)</a></p>` : ''}
${worklistUrl ? `<p><a href="${escapeHtml(worklistUrl)}">Download remediation worklist</a></p>` : ''}
</details>` : ''}
<section class="finding-browser" aria-labelledby="findings"><h2 id="findings">Findings</h2>
<div class="copy-actions">${reportCopyButton('Copy report summary', [
  'IsAgentReady readiness report',
  ...(reportId ? ['Report ID: ' + reportId] : []),
  'Scope: static HTML checks on one document.',
  ...(assessment ? ['Provisional score: ' + score, 'Coverage: ' + assessment.coveragePercent + '%'] : []),
  'Passed: ' + counts.pass, 'Failed: ' + counts.fail, 'Not applicable: ' + counts['not-applicable'],
].join('\n'))}</div>
<ul aria-label="Finding summary">
<li>Passed: ${counts['pass']}</li>
<li>Failed: ${counts['fail']}</li>
<li>Not applicable: ${counts['not-applicable']}</li>
</ul>
${reportFilters('Filter findings', filters)}
${findings.join('\n')}
</section>
${reportId ? `<p>Report ID <code>${escapeHtml(reportId)}</code></p>` : ''}
`, { copyControls: true, styles: `
.report-index { display:flex; flex-wrap:wrap; gap:.6rem 1.5rem; padding:1rem .25rem; border-bottom:1px solid #cad4c7; }
.report-index a { font-weight:650; }
.metric-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr)); gap:.75rem; margin:1rem 0; }
.metric-grid div { padding:1rem; background:#f0f4eb; border-radius:.65rem; }
.metric-grid strong { display:block; font-size:2rem; line-height:1.15; color:#244938; }
.journey-row { padding:.85rem 0; border-top:1px solid #dae2d8; }
.journey-row p { max-width:75ch; }
.journey-proof { border-left:4px solid #477651; }
.journey-proof li { margin:.55rem 0; }
.proof-label { color:#365e44; font-weight:700; }
@media print { .report-index { display:none; } }
` });
}
