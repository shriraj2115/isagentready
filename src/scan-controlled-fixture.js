import { scanFixture } from './controlled-fixture.js';
import { saveReport } from './report-file.js';

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/scan-controlled-fixture.js <utf8-html-file> <report.json>');
  }
  const report = await scanFixture(process.argv[2]);
  await saveReport(process.argv[3], JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
