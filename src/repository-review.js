import { escapeHtml, reportPage } from './report-html.js';

const signals = [
  ['Project overview', /^readme(?:\.md|\.rst|\.txt)?$/i, 'Add a root README with setup and verification commands.'],
  ['Agent instructions', /^(AGENTS|CLAUDE)\.md$/, 'Document repository-specific instructions for coding agents.'],
  ['Tests', /(?:^|\/)(?:tests?|__tests__)\/|(?:\.test|\.spec)\.[^.]+$|_test\.go$/, 'Provide discoverable tests for the main workflows.'],
  ['Continuous integration', /^\.github\/workflows\/[^/]+\.ya?ml$/, 'Define a GitHub Actions verification workflow.'],
  ['Contributor guidance', /^(?:\.github\/)?contributing\.md$/i, 'Describe the contribution and review process.'],
  ['Security reporting', /^(?:\.github\/)?security\.md$/i, 'Document a private vulnerability reporting channel.'],
];

export function repositoryForm() {
  return reportPage('Repository assessment', `<header class="report-header"><p class="report-brand">IsAgentReady</p><h1>Repository assessment</h1>
<p>Assess a Git file inventory or explore an existing Ambient Code assessment.</p></header>
<section class="panel"><form method="post"><label>Assessment source<select name="mode"><option value="github">Public GitHub repository URL</option><option value="inventory">Git file inventory</option>
<option value="ambient">Ambient Code AgentReady JSON</option></select></label>
<label>Enter a GitHub repository URL, the output of <code>git ls-tree -r --name-only HEAD</code> or the exported assessment JSON
<textarea name="input" rows="10" required style="display:block;width:100%"></textarea></label><button>Review repository</button></form></section>`, { formAction: "'self'" });
}

export function repositoryResult(mode, input, revision) {
  if (!input?.trim()) throw new Error('Missing input');
  let subtitle, cards;
  if (mode === 'inventory') {
    const paths = input.trim().split(/\r?\n/);
    if (paths.some(path => !path || path.startsWith('/') || path.includes('\0'))) throw new Error('Invalid paths');
    const checks = signals.map(([name, pattern, guidance]) => ({ name, path: paths.find(path => pattern.test(path)), guidance }));
    subtitle = `${revision ? escapeHtml(revision) + ' · ' : ''}File presence v1 · ${checks.filter(check => check.path).length} of ${checks.length} repository signals found. File contents and test execution are unverified.`;
    cards = checks.map(check => `<article><h2>${check.name}</h2><p>${check.path ? 'Observed · <code>' + escapeHtml(check.path) + '</code>' : 'No matching path · ' + check.guidance}</p></article>`);
  } else if (mode === 'ambient') {
    const data = JSON.parse(input);
    if (data?.schema_version !== '1.0.0' || !Number.isFinite(data.overall_score) || data.overall_score < 0 || data.overall_score > 100 ||
        !Array.isArray(data.findings) || data.findings.length !== data.attributes_total) throw new Error('Unsupported assessment');
    subtitle = `Imported Ambient Code AgentReady assessment · ${data.overall_score}/100 · ${escapeHtml(data.certification_level)}. Values were supplied by the assessment author.`;
    cards = data.findings.map(row => {
      if (typeof row.attribute?.name !== 'string' || typeof row.status !== 'string' || !Array.isArray(row.evidence)) throw new Error('Invalid finding');
      return `<article><details><summary>${escapeHtml(row.attribute.name)} · ${escapeHtml(row.status)}</summary>
<p>Measured value · ${escapeHtml(row.measured_value ?? 'Unavailable')}</p><ul>${row.evidence.map(line => '<li>' + escapeHtml(line) + '</li>').join('')}</ul>
${row.remediation ? '<p>' + escapeHtml(row.remediation.summary) + '</p>' : ''}</details></article>`;
    });
  } else throw new Error('Unknown mode');
  return reportPage('Repository readiness report', `<header class="report-header"><p class="report-brand">Coding agent readiness</p><h1>Repository report</h1><p>${subtitle}</p></header>
<p><a href="/repository">Review another repository</a></p>${cards.join('')}`);
}
