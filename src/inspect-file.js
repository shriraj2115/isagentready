import { MAX_DOCUMENT_BYTES } from './static-evidence.js';
import { buildStaticReport } from './static-report.js';
import { readBoundedFile, saveReport } from './report-file.js';

try {
  const [input, output, ...extra] = process.argv.slice(2);
  if (!input || extra.length) {
    throw new Error('Usage: node src/inspect-file.js <utf8-html-file> [report.json]');
  }
  const report = buildStaticReport(await readBoundedFile(input, MAX_DOCUMENT_BYTES));
  const json = JSON.stringify(report, null, 2) + '\n';
  if (output) await saveReport(output, json);
  else process.stdout.write(json);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
