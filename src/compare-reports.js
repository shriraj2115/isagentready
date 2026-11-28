import { verifyReportIntegrity } from './report-integrity.js';
import { compareReports } from './report-comparison.js';
import { comparisonHtml } from './comparison-html.js';
import { readBoundedFile } from './report-file.js';

async function readReport(path) {
  const bytes = await readBoundedFile(path, 256 * 1024);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  verifyReportIntegrity(report);
  return report;
}


try {
  const args = process.argv.slice(2);
  const options = new Set();
  const flags = new Set(['--html', '--fail-on-regression', '--fail-on-change']);
  while (flags.has(args[0])) {
    options.add(args.shift());
  }
  if (args.length !== 2) {
    throw new Error('Usage: node src/compare-reports.js [--html] [--fail-on-regression] [--fail-on-change] <before.json> <after.json>');
  }
  const [before, after] = await Promise.all(args.map(readReport));
  const comparison = compareReports(before, after);
  process.stdout.write(options.has('--html') ? comparisonHtml(comparison, { before, after }) : JSON.stringify(comparison, null, 2) + '\n');
  const anyChange = options.has('--fail-on-change') && comparison.changes.length > 0;
  const regression = options.has('--fail-on-regression') &&
    comparison.changes.some(({ type }) => type === 'regression');
  if (anyChange || regression) {
    process.exitCode = 2;
  }
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
