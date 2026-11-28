import { compareReports } from './report-comparison.js';
import { readBoundedFile } from './report-file.js';

const maxSnapshotBytes = 5 * 1024 * 1024;

async function readPages(path) {
  const bytes = await readBoundedFile(path, maxSnapshotBytes);
  const snapshot = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (snapshot?.schemaVersion !== 1 || snapshot.scope !== 'local-html-page-set' ||
      !Array.isArray(snapshot.pages) || snapshot.pageCount !== snapshot.pages.length ||
      snapshot.pages.length < 2 || snapshot.pages.length > 20) {
    throw new Error('Unsupported local page-set snapshot: ' + path);
  }

  const pages = new Map();
  for (const entry of snapshot.pages) {
    const { document, report } = entry ?? {};
    if (typeof document !== 'string' || !document || pages.has(document) || report?.scope !== 'offline-static-html') {
      throw new Error('Invalid or duplicate document in snapshot: ' + path);
    }
    // Validate every page, including pages present in only one snapshot.
    compareReports(report, report);
    pages.set(document, report);
  }
  return pages;
}

try {
  const args = process.argv.slice(2);
  const failOnRegression = args[0] === '--fail-on-regression';
  if (failOnRegression) args.shift();
  if (args.length !== 2) {
    throw new Error('Usage: node src/compare-site-files.js [--fail-on-regression] <before.json> <after.json>');
  }
  const [before, after] = await Promise.all(args.map(readPages));
  const added = [...after.keys()].filter((document) => !before.has(document)).sort();
  const removed = [...before.keys()].filter((document) => !after.has(document)).sort();
  const pages = [...before.keys()].filter((document) => after.has(document)).sort().map((document) => ({
    document,
    changes: compareReports(before.get(document), after.get(document)).changes,
  }));
  const regressions = pages.reduce((count, page) =>
    count + page.changes.filter(({ type }) => type === 'regression').length, 0);
  const improvements = pages.reduce((count, page) =>
    count + page.changes.filter(({ type }) => type === 'improvement').length, 0);
  const comparison = {
    schemaVersion: 1,
    scope: 'local-html-page-set',
    summary: {
      comparedPages: pages.length,
      unchangedPages: pages.filter(({ changes }) => changes.length === 0).length,
      improvements,
      regressions,
    },
    added,
    removed,
    pages,
  };
  process.stdout.write(JSON.stringify(comparison, null, 2) + '\n');
  if (failOnRegression && regressions > 0) process.exitCode = 2;
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
