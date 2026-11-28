import { assessStaticFindings } from './static-assessment.js';
import { escapeHtml, reportCopyButton, reportFilters, reportPage } from './report-html.js';

const comparisonStyles = `
  :root { color-scheme: light; }
  body { margin: 0; background: #f1f5f3; color: #172c29; }
  main { max-width: 60rem; margin: clamp(1rem, 5vw, 4rem) auto; }
  .report-header { background: #113934; color: #fff; padding: clamp(1.5rem, 5vw, 3rem); border-radius: 1rem; }
  .report-header h1 { margin: .35rem 0; font: 700 clamp(2rem, 6vw, 3.6rem)/1.12 Georgia, serif; }
  .report-header p { margin: .5rem 0 0; color: #d4ebe5; }
  .report-brand { font-size: .8rem; letter-spacing: .08em; text-transform: uppercase; }
  .verification, .assessment { margin: 1.25rem 0; padding: 1.25rem; background: #fff; border: 1px solid #ceddd7; border-radius: .85rem; }
  .verification ul { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr)); gap: .6rem; }
  .verification li { padding: .75rem; border-radius: .5rem; background: #e6f3ed; font-weight: 650; }
  .verification p { margin-bottom: 0; color: #405b55; font-size: .92rem; }
  table { width: 100%; border-collapse: collapse; text-align: left; }
  caption { text-align: left; font-weight: 700; font-size: 1.125rem; margin-bottom: .55rem; }
  th, td { padding: .55rem .35rem; border-bottom: 1px solid #dbe5e0; }
  .findings { margin-top: 2rem; }
  .findings article { padding: 1rem 1.25rem; border-color: #ceddd7; }
  .findings article > p { color: #365d53; margin: .25rem 0; font-weight: 650; }
  .findings dl { margin: .75rem 0 0; display: grid; grid-template-columns: auto 1fr; column-gap: 1rem; }
  .findings dd { margin: 0; min-width: 0; }
  .report-references { color: #405b55; font-size: .875rem; }
  @media print {
    body, .report-header { background: white; color: #172c29; }
    .report-header { padding: 0; }
    .report-header p { color: #405b55; }
    main { margin: 0; }
    article, .verification, .assessment { break-inside: avoid; }
    .report-downloads { display: none; }
  }
`;

const labels = {
  'rule-set-change': 'Rule set change',
  'evidence-change': 'Evidence change',
  'applicability-change': 'Applicability change',
  regression: 'Regression',
  improvement: 'Improvement',
};

function assessmentSummary(before, after) {
  const assessments = [before, after].map((report) => report?.assessment?.methodology === 'static-foundation-v1'
    ? assessStaticFindings(report.findings) : null);
  if (assessments.every((assessment) => !assessment)) return '';
  const rows = assessments.map((assessment, index) => {
    const label = index === 0 ? 'Before' : 'After';
    const score = assessment ? assessment.score ?? 'Withheld' : 'Unavailable';
    const coverage = assessment ? `${assessment.coveragePercent}% (${assessment.evaluated} of ${assessment.applicable})` : 'Unavailable';
    return { label, score, coverage };
  });
  return `<section class="assessment"><table>
<caption>Provisional static foundation assessment</caption>
<thead><tr><th scope="col">Report</th><th scope="col">Score</th><th scope="col">Coverage</th></tr></thead>
<tbody>${rows.map(({ label, score, coverage }) =>
    `<tr><th scope="row">${label}</th><td>${score}</td><td>${coverage}</td></tr>`).join('')}</tbody>
</table>
<div class="copy-actions">${reportCopyButton('Copy scores and coverage', [
    'Provisional static foundation assessment',
    ...rows.map(({ label, score, coverage }) => label + ' | Score: ' + score + ' | Coverage: ' + coverage),
  ].join('\n'))}</div></section>`;
}

function verificationSummary(changes, before, after) {
  if (!before || !after) return '';
  const priorFailures = new Map(before.findings.filter(({ status }) => status === 'fail')
    .map(({ id, version }) => [id, version]));
  const stillFailing = after.findings.filter(({ id, version, status }) =>
    status === 'fail' && priorFailures.get(id) === version).length;
  const fixed = changes.filter(({ type }) => type === 'improvement').length;
  const regressed = changes.filter(({ type }) => type === 'regression').length;
  const review = changes.filter(({ type }) => type === 'rule-set-change' || type === 'applicability-change').length;
  return `<section class="verification" aria-labelledby="verification-summary">
<h2 id="verification-summary">Verification summary</h2>
<ul>
<li>Verified fixed: ${fixed}</li>
<li>Regressed: ${regressed}</li>
<li>Still failing: ${stillFailing}</li>
<li>Check scope or rule changed: ${review}</li>
</ul>
<div class="copy-actions">${reportCopyButton('Copy verification summary', [
  'IsAgentReady repair verification', 'Scope: static HTML checks.',
  'Verified fixed: ' + fixed, 'Regressed: ' + regressed, 'Still failing: ' + stillFailing,
  'Check scope or rule changed: ' + review,
].join('\n'))}</div>
<p>A fix is verified when the same rule version goes from failing to passing on the rescan. This comparison covers static HTML checks.</p>
</section>`;
}

export function comparisonHtml({ scope, changes }, { before, after, reportIds, downloadUrl, verificationUrl, projectName } = {}) {
  const cards = changes.map((change) => {
    let before = change.from;
    let after = change.to;
    if (change.type === 'rule-set-change') {
      before = change.beforeVersion === null ? 'Absent' : `Version ${change.beforeVersion}`;
      after = change.afterVersion === null ? 'Absent' : `Version ${change.afterVersion}`;
    }
    if (change.type === 'evidence-change') {
      before = change.beforeObservation;
      after = change.afterObservation;
    }
    return `<article data-status="${change.type}">
<h2>${escapeHtml(change.id)}</h2>
<p>${labels[change.type]}</p>
<details open><summary>Before and after evidence</summary>
<dl><dt>Before</dt><dd>${escapeHtml(before)}</dd><dt>After</dt><dd>${escapeHtml(after)}</dd></dl>
<div class="copy-actions">${reportCopyButton('Copy comparison evidence',
    [change.id, labels[change.type], 'Before: ' + before, 'After: ' + after].join('\n'))}</div></details>
</article>`;
  });
  const changeKinds = new Set(changes.map(({ type }) => type === 'improvement' || type === 'regression' ? type : 'other'));
  const filters = [['improvement', 'Verified fixes'], ['regression', 'Regressions'], ['other', 'Other changes']]
    .filter(([type]) => changeKinds.has(type));
  const capture = scope === 'offline-static-html' ? 'Local HTML files' : 'Controlled HTTP fixtures';
  return reportPage('IsAgentReady comparison', `<header class="report-header">
<p class="report-brand">IsAgentReady · Repair verification</p>
<h1>${projectName ? escapeHtml(projectName) : 'Before and after'}</h1>
<p>${capture} · ${changes.length} changes</p>
</header>
${verificationSummary(changes, before, after)}
${assessmentSummary(before, after)}
${downloadUrl || verificationUrl ? `<nav class="report-downloads" aria-label="Report downloads">
${downloadUrl ? `<p><a href="${escapeHtml(downloadUrl)}">Download comparison (HTML)</a></p>` : ''}
${verificationUrl ? `<p><a href="${escapeHtml(verificationUrl)}">Download repair verification (JSON)</a></p>` : ''}
</nav>` : ''}
<section class="findings finding-browser" aria-labelledby="finding-details">
<h2 id="finding-details">What changed</h2>
${reportFilters('Filter changes', filters)}
${cards.length ? cards.join('\n') : '<p>No changes detected.</p>'}
</section>
${reportIds ? `<p class="report-references">Before report <code>${escapeHtml(reportIds[0])}</code><br>
After report <code>${escapeHtml(reportIds[1])}</code></p>` : ''}
`, { styles: comparisonStyles, copyControls: true });
}
