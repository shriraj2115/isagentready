import { benchmarkFingerprint } from './benchmark-fingerprint.js';
export function runTaskSuite(suite, cases, verify, target) {
  const results = cases.map(({ id, html, expected }) => {
    const actual = verify(html, target);
    return { id, expected, actual, matched: actual === expected };
  });
  const mismatches = results.filter(({ matched }) => !matched).length;
  process.stdout.write(JSON.stringify({ suite, version: 1, inputSha256: benchmarkFingerprint({ cases, target }), total: results.length, mismatches, results }, null, 2) + '\n');
  if (mismatches) process.exitCode = 2;
}
