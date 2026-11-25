import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createLocalReportServer } from './local-reports.js';

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/serve-fixture.js <fixture.html> <report-directory>');
  }
  const [, , fixture, directory] = process.argv;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const server = createLocalReportServer({ fixture, directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.stdout.write(`http://127.0.0.1:${server.address().port}/\n`);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
