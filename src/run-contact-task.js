import { verifyContactTask } from './contact-task.js';
import { readBoundedFile } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

try {
  const [fixture, expectedPath] = process.argv.slice(2);
  if (process.argv.length !== 4 || !expectedPath.startsWith('/') || expectedPath.startsWith('//')) {
    throw new Error('Usage: node src/run-contact-task.js <fixture.html> <expected-path>');
  }
  const body = await readBoundedFile(fixture, MAX_DOCUMENT_BYTES);
  const html = new TextDecoder('utf-8', { fatal: true }).decode(body);
  const outcome = verifyContactTask(html, expectedPath);
  process.stdout.write(JSON.stringify({ task: 'locate-contact-link', version: 1, outcome }) + '\n');
  if (outcome !== 'success') process.exitCode = 2;
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
