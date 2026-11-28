import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { startFixtureBroker } from './fixture-broker.js';
import { startFixtureJobs } from './fixture-job-worker.js';
import { createLocalReportServer } from './local-reports.js';
import { postgresReportStore } from './postgres-report-store.js';

let store;
let server;
let stopWorker;
let stopping;

function shutdown() {
  stopping ??= (async () => {
    try {
      await Promise.all([
        server?.listening ? new Promise((resolve) => server.close(resolve)) : undefined,
        stopWorker?.(),
      ]);
    } finally {
      await store?.close();
    }
  })();
  return stopping;
}

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/serve-fixture.js <fixture.html> <report-directory>');
  }
  const [, , fixture, directory] = process.argv;
  const connection = process.env.ISAGENTREADY_DATABASE_URL;
  const brokerSocket = process.env.ISAGENTREADY_BROKER_SOCKET;
  const maxPending = process.env.ISAGENTREADY_MAX_PENDING_SCANS;
  const maxPendingPerWorkspace = process.env.ISAGENTREADY_MAX_PENDING_PER_WORKSPACE;
  const maxRequestsPerMinute = process.env.ISAGENTREADY_MAX_SCAN_REQUESTS_PER_MINUTE;
  const entitlementMode = process.env.ISAGENTREADY_REQUIRE_REPORT_ENTITLEMENT ?? '0';
  if (entitlementMode !== '0' && entitlementMode !== '1') {
    throw new Error('Set ISAGENTREADY_REQUIRE_REPORT_ENTITLEMENT to 0 or 1');
  }
  if (brokerSocket && !connection) throw new Error('Fixture broker requires PostgreSQL');
  store = connection ? await postgresReportStore(connection, {
    maxPending: maxPending === undefined ? undefined : Number(maxPending),
    monthlyScanLimits: process.env.ISAGENTREADY_WORKSPACE_MONTHLY_SCAN_LIMITS,
    maxRequestsPerMinute: maxRequestsPerMinute === undefined ? undefined : Number(maxRequestsPerMinute),
    maxPendingPerWorkspace: maxPendingPerWorkspace === undefined ? undefined : Number(maxPendingPerWorkspace),
  }) : undefined;
  if (!store) await mkdir(directory, { recursive: true, mode: 0o700 });
  let broker;
  server = createLocalReportServer({ fixture, directory, store, apiToken: process.env.ISAGENTREADY_API_TOKEN,
    brokerSnapshot: () => broker?.snapshot(), requireReportEntitlement: entitlementMode === '1',
    workspaceTokens: process.env.ISAGENTREADY_WORKSPACE_TOKENS });
  if (brokerSocket) {
    broker = await startFixtureBroker(store.jobs, brokerSocket);
    stopWorker = broker.close;
  } else if (store) {
    stopWorker = startFixtureJobs(store.jobs, fixture);
  }
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => {
      void shutdown().catch(() => {
        process.stderr.write('Fixture service could not shut down cleanly.\n');
        process.exitCode = 1;
      });
    });
  }
  process.stdout.write(`http://127.0.0.1:${server.address().port}/\n`);
} catch (error) {
  await shutdown().catch(() => {});
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
