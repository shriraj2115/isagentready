import { escapeHtml, reportPage } from './report-html.js';

const labels = {
  'rule-set-change': 'Rule set change',
  'evidence-change': 'Evidence change',
  'applicability-change': 'Applicability change',
  regression: 'Regression',
  improvement: 'Improvement',
};

export function comparisonHtml({ scope, changes }) {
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
    return `<article>
<h2>${escapeHtml(change.id)}</h2>
<p>${labels[change.type]}</p>
<dl><dt>Before</dt><dd>${escapeHtml(before)}</dd><dt>After</dt><dd>${escapeHtml(after)}</dd></dl>
</article>`;
  });
  const capture = scope === 'offline-static-html' ? 'Local HTML files' : 'Controlled HTTP fixtures';
  return reportPage('IsAgentReady comparison', `<h1>IsAgentReady comparison</h1>
<p>${capture} · ${changes.length} changes</p>
${cards.length ? cards.join('\n') : '<p>No changes detected.</p>'}
`);
}
