import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scripts = [
  ['contact', 'run-contact-suite.js'],
  ['privacy', 'run-privacy-suite.js'],
  ['discovery-pairs', 'run-discovery-pairs.js'],
  ['price', 'run-price-suite.js'],
  ['price-profiles', 'run-price-profiles.js'],
];

function countMismatches(results) {
  if (!Array.isArray(results) || !results.length) return null;
  const ids = new Set();
  let count = 0;
  for (const row of results) {
    if (typeof row?.id !== 'string' || !row.id || ids.has(row.id) ||
        typeof row.matched !== 'boolean') return null;
    ids.add(row.id);
    if (!row.matched) count++;
  }
  return count;
}

function validReport(report, id, exitStatus) {
  if (typeof report?.inputSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(report.inputSha256)) return false;
  const count = countMismatches(report.results);
  if (count === null) return false;
  if (id !== 'price-profiles' && report.total !== report.results.length) return false;
  const paired = id === 'price-profiles' ? countMismatches(report.pairedResults) : 0;
  if (paired === null) return false;
  const mismatches = count + paired;
  return report.mismatches === mismatches && exitStatus === (mismatches ? 2 : 0);
}

const suites = scripts.map(([id, script]) => {
  const path = fileURLToPath(new URL(script, import.meta.url));
  const run = spawnSync(process.execPath, [path], {
    encoding: 'utf8', timeout: 5000, maxBuffer: 256 * 1024,
  });
  if (run.error || (run.status !== 0 && run.status !== 2)) {
    return { id, status: 'execution-error', detail: run.error?.code ?? run.signal ?? run.status };
  }

  try {
    const report = JSON.parse(run.stdout);
    if (!validReport(report, id, run.status)) {
      return { id, status: 'execution-error', detail: 'invalid-report' };
    }
    const status = run.status === 0 ? 'pass' : 'mismatch';
    return { id, status, report };
  } catch {
    return { id, status: 'execution-error', detail: 'invalid-json' };
  }
});

process.stdout.write(JSON.stringify({ schemaVersion: 1, suites }, null, 2) + '\n');
if (suites.some(({ status }) => status === 'execution-error')) process.exitCode = 1;
else if (suites.some(({ status }) => status === 'mismatch')) process.exitCode = 2;
