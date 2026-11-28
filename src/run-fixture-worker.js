import { fixtureBrokerJobs } from './local-fixture-broker.js';
import { captureDockerFixture } from './docker-fixture-capture.js';
import { loadJobFixture, startFixtureJobs } from './fixture-job-worker.js';
import { postgresReportStore } from './postgres-report-store.js';

try {
  const [fixture, sandbox] = process.argv.slice(2);
  const connection = process.env.ISAGENTREADY_DATABASE_URL;
  const brokerUrl = process.env.ISAGENTREADY_FIXTURE_BROKER_URL;
  if (!fixture || Boolean(connection) === Boolean(brokerUrl) || (sandbox !== undefined && sandbox !== '--docker') || process.argv.length > 4) {
    process.stderr.write('Set either ISAGENTREADY_DATABASE_URL or ISAGENTREADY_FIXTURE_BROKER_URL and run node src/run-fixture-worker.js <fixture.html> [--docker].\n');
    process.exit(1);
  }
  await loadJobFixture(fixture);
  const store = connection ? await postgresReportStore(connection) : undefined;
  const jobs = store?.jobs ?? fixtureBrokerJobs(brokerUrl, process.env.ISAGENTREADY_FIXTURE_BROKER_TOKEN);
  const stop = startFixtureJobs(jobs, fixture, { keepAlive: true, capture: sandbox ? captureDockerFixture : undefined });
  const shutdown = async () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    await stop();
    await store?.close();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
} catch {
  process.stderr.write('Fixture worker startup failed. Check the fixture path and worker configuration.\n');
  process.exitCode = 1;
}
