import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scripts = [
  ['contact', 'run-contact-suite.js'],
  ['privacy', 'run-privacy-suite.js'],
  ['discovery-pairs', 'run-discovery-pairs.js'],
  ['price', 'run-price-suite.js'],
  ['price-profiles', 'run-price-profiles.js'],
];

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
    const status = run.status === 0 ? 'pass' : 'mismatch';
    return { id, status, report };
  } catch {
    return { id, status: 'execution-error', detail: 'invalid-json' };
  }
});

process.stdout.write(JSON.stringify({ schemaVersion: 1, suites }, null, 2) + '\n');
if (suites.some(({ status }) => status === 'execution-error')) process.exitCode = 1;
else if (suites.some(({ status }) => status === 'mismatch')) process.exitCode = 2;
