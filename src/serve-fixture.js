import { startFixtureJobs } from './fixture-job-worker.js';
import { postgresReportStore } from './postgres-report-store.js';
import { mkdir } from 'node:fs/promises';
import { once } from 'node:events';
import { createLocalReportServer } from './local-reports.js';

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/serve-fixture.js <fixture.html> <report-directory>');
  }
  const [, , fixture, directory] = process.argv;
  const connection = process.env.ISAGENTREADY_DATABASE_URL;
  const maxPending = process.env.ISAGENTREADY_MAX_PENDING_SCANS;
  const store = connection ? await postgresReportStore(connection, {
    maxPending: maxPending === undefined ? undefined : Number(maxPending),
  }) : undefined;
  if (!store) await mkdir(directory, { recursive: true, mode: 0o700 });
  const server = createLocalReportServer({ fixture, directory, store, apiToken: process.env.ISAGENTREADY_API_TOKEN });
  if (store) {
    const stop = startFixtureJobs(store.jobs, fixture);
    server.on('close', () => { void stop().then(() => store.close()); });
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.stdout.write(`http://127.0.0.1:${server.address().port}/\n`);
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
