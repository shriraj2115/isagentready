import { createHash } from 'node:crypto';
import { scanFixtureBytes } from './controlled-fixture.js';
import { addReportIntegrity } from './report-integrity.js';
import { readBoundedFile } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

export async function loadJobFixture(path) {
  const body = await readBoundedFile(path, MAX_DOCUMENT_BYTES);
  return { body, fingerprint: createHash('sha256').update(body).digest('hex') };
}

export function startFixtureJobs(jobs, path) {
  let current;
  const timer = setInterval(() => {
    current ??= run().catch(() => {
      process.stderr.write('Fixture job processing failed.\n');
    }).finally(() => { current = undefined; });
  }, 200);
  timer.unref();

  async function run() {
    const job = await jobs.claim();
    if (!job) return;
    const { report, error } = await executeFixtureJob(path, job);
    await jobs.finish(job, report === null ? null : JSON.stringify(report), error);
  }

  return async () => {
    clearInterval(timer);
    await current;
  };
}

export async function executeFixtureJob(path, job) {
  try {
    const { body, fingerprint } = await loadJobFixture(path);
    if (fingerprint !== job.fixture_sha256) return { report: null, error: 'fixture-changed' };
    return { report: addReportIntegrity(await scanFixtureBytes(body)), error: null };
  } catch {
    return { report: null, error: 'fixture-scan-failed' };
  }
}
