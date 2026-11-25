import { readBoundedFile } from './report-file.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => entities[character]);

function render(report) {
  const scopes = new Map([
    ['offline-static-html', 'Local HTML file'],
    ['single-http-document', 'Single HTTP document'],
  ]);
  if (report?.schemaVersion !== 1 || !scopes.has(report.scope) || !Array.isArray(report.findings)) {
    throw new Error('Unsupported report format');
  }
  const counts = new Map([['pass', 0], ['fail', 0], ['not-applicable', 0]]);
  const findings = report.findings.map((finding) => {
    const fields = [finding?.id, finding?.status, finding?.evidence?.locator, finding?.remediation];
    if (!fields.every((field) => typeof field === 'string')) throw new Error('Invalid finding');
    if (!counts.has(finding.status)) throw new Error('Unsupported finding status');
    counts.set(finding.status, counts.get(finding.status) + 1);
    const [id, status, locator, remediation] = fields.map(escape);
    const observation = finding.evidence.observation;
    if (observation !== undefined && typeof observation !== 'string') throw new Error('Invalid observation');
    const detail = observation ? `<p>Observation: ${escape(observation)}</p>` : '';
    return `<article><h2>${id}</h2><p>${status} · <code>${locator}</code></p>${detail}<p>${remediation}</p></article>`;
  });
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>IsAgentReady report</title>
<style>
body { font: 1rem/1.6 system-ui, sans-serif; background: #f4f6f9; color: #17233a; }
main { max-width: 44rem; margin: 3rem auto; padding: 0 1rem; overflow-wrap: anywhere; }
article { padding: 1rem 1.5rem; margin: 1rem 0; background: white; border: 1px solid #d8dfea; border-radius: .75rem; }
h2 { margin: 0; font-size: 1.125rem; }
</style>
<main>
<h1>IsAgentReady report</h1>
<p>${report.controlledFixture === true ? 'Controlled HTTP fixture' : scopes.get(report.scope)} · ${findings.length} findings</p>
<ul aria-label="Finding summary">
<li>Passed: ${counts.get('pass')}</li>
<li>Failed: ${counts.get('fail')}</li>
<li>Not applicable: ${counts.get('not-applicable')}</li>
</ul>
${findings.join('\n')}
</main>
</html>\n`;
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
