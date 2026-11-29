import { readBoundedFile, saveReport } from './report-file.js';
import { siteTrainingDataset } from './site-training-import.js';

try {
  if (process.argv.length !== 4) throw new Error('Usage: node src/import-site-outcomes.js reviewed-sites.json dataset.json');
  const input = await readBoundedFile(process.argv[2], 1024 * 1024);
  let batch;
  try { batch = JSON.parse(input); } catch { throw new Error('Invalid input JSON'); }
  await saveReport(process.argv[3], JSON.stringify(siteTrainingDataset(batch)) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
