import { readBoundedFile, saveReport } from './report-file.js';
import { renderExternalRequests, summarizeExternalRequests } from './external-requests.js';

try {
  const [site, input, output, ...extra] = process.argv.slice(2);
  if (!output || extra.length) throw new Error('Usage: node src/inspect-external-requests.js <site-url> <journey.har> <report.html>');
  const bytes = await readBoundedFile(input, 16 * 1024 * 1024);
  let har;
  try { har = JSON.parse(bytes); } catch { throw new Error('Invalid HAR JSON'); }
  await saveReport(output, renderExternalRequests(summarizeExternalRequests(site, har)));
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
