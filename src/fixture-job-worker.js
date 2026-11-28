import { createHash } from 'node:crypto';
import { scanFixtureBytes } from './controlled-fixture.js';
import { addReportIntegrity } from './report-integrity.js';
import { readBoundedFile } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

export async function loadJobFixture(path) {
  const body = await readBoundedFile(path, MAX_DOCUMENT_BYTES);
  return { body, fingerprint: createHash('sha256').update(body).digest('hex') };
}

export function startFixtureJobs(jobs, path, { keepAlive = false, capture = scanFixtureBytes } = {}) {
  let current;
  const timer = setInterval(() => {
    current ??= run().catch(() => {
      process.stderr.write('Fixture job processing failed.\n');
    }).finally(() => { current = undefined; });
  }, 200);
  if (!keepAlive) timer.unref();

  async function run() {
    const job = await jobs.claim();
    if (!job) return;
    let report = null;
    let error = null;
    try {
      const { body, fingerprint } = await loadJobFixture(path);
      if (fingerprint === job.fixture_sha256) {
        report = JSON.stringify(addReportIntegrity(await capture(body)));
      } else {
        error = 'fixture-changed';
      }
    } catch {
      error = 'fixture-scan-failed';
    }
    await jobs.finish(job, report, error);
  }

  return async () => {
    clearInterval(timer);
    await current;
  };
}
