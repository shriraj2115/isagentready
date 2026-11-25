import { readBoundedFile } from './report-file.js';
import { renderReport } from './render-report.js';

try {
  if (process.argv.length !== 3) throw new Error('Usage: node src/view-report.js <report.json>');
  const input = await readBoundedFile(process.argv[2], 256 * 1024);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(input));
  process.stdout.write(renderReport(report));
} catch {
  process.stderr.write('Could not open report. Supply a valid version 1 report file.\n');
  process.exitCode = 1;
}
