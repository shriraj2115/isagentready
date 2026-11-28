import { inspectPricingJourney } from './pricing-journey.js';
import { readBoundedFile, saveReport } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

try {
  const [input, output] = process.argv.slice(2);
  if (!input || !output) throw new Error('Usage: node src/inspect-pricing-journey.js capture.json report.json');
  const capture = JSON.parse(await readBoundedFile(input, 4 * MAX_DOCUMENT_BYTES));
  await saveReport(output, JSON.stringify(inspectPricingJourney(capture), null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
