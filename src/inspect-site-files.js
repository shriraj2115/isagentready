import { realpath, stat } from 'node:fs/promises';
import { readBoundedFile, saveReport } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';
import { buildStaticReport } from './static-report.js';

const maxPages = 20;

try {
  const [output, ...inputs] = process.argv.slice(2);
  if (!output || inputs.length < 2 || inputs.length > maxPages) {
    throw new Error('Usage: node src/inspect-site-files.js <output.json> <page.html> <page.html> [more pages, up to 20]');
  }

  const seen = new Set();
  const pages = [];
  const failures = new Map();
  for (const input of inputs) {
    const path = await realpath(input);
    if (seen.has(path)) throw new Error('Each page must be a distinct file: ' + input);
    seen.add(path);
    if (!(await stat(path)).isFile()) throw new Error('Expected a regular HTML file: ' + input);
    const report = buildStaticReport(await readBoundedFile(path, MAX_DOCUMENT_BYTES));
    pages.push({ document: input, report });

    for (const finding of report.findings) {
      if (finding.status !== 'fail') continue;
      const key = JSON.stringify([finding.id, finding.version]);
      if (!failures.has(key)) {
        failures.set(key, { ruleId: finding.id, ruleVersion: finding.version, occurrences: [] });
      }
      failures.get(key).occurrences.push({
        document: input, locator: finding.evidence.locator, observation: finding.evidence.observation,
      });
    }
  }

  const issues = Array.from(failures.values(), (issue) => ({
    ...issue, affectedPages: issue.occurrences.length,
  })).sort((a, b) => b.affectedPages - a.affectedPages || a.ruleId.localeCompare(b.ruleId));

  const siteReport = {
    schemaVersion: 1,
    scope: 'local-html-page-set',
    pageCount: pages.length,
    issues,
    pages,
  };
  await saveReport(output, JSON.stringify(siteReport, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
