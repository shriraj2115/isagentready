export function runLinkSuite(suite, cases, verify, expectedPath) {
  const results = cases.map(({ id, html, expected }) => {
    const actual = verify(html, expectedPath);
    return { id, expected, actual, matched: actual === expected };
  });
  const mismatches = results.filter(({ matched }) => !matched).length;
  process.stdout.write(JSON.stringify({ suite, version: 1, total: results.length, mismatches, results }, null, 2) + '\n');
  if (mismatches) process.exitCode = 2;
}
