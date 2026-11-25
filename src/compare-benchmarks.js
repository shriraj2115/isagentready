import { isDeepStrictEqual } from 'node:util';
import { readBoundedFile } from './report-file.js';

function indexRows(rows) {
  if (!Array.isArray(rows)) throw new Error('Invalid benchmark rows');
  const index = new Map();
  for (const row of rows) {
    if (typeof row?.id !== 'string' || !row.id || index.has(row.id)) {
      throw new Error('Invalid or duplicate benchmark row ID');
    }
    index.set(row.id, row);
  }
  return index;
}

function changedRows(before, after) {
  const prior = indexRows(before);
  const current = indexRows(after);
  const ids = [...new Set([...prior.keys(), ...current.keys()])].sort();
  return ids.filter((id) => !isDeepStrictEqual(prior.get(id), current.get(id)));
}

function compareSuite(before, after) {
  if (!before || !after) return { id: (before ?? after).id, status: 'suite-set-change' };
  const id = before.id;
  const prior = before.report;
  const current = after.report;
  if (!prior || !current || before.status === 'execution-error' || after.status === 'execution-error') {
    return { id, status: 'unavailable' };
  }
  if (prior.suite !== current.suite || prior.version !== current.version) {
    return { id, status: 'version-change' };
  }
  if (![prior, current].every(({ inputSha256 }) =>
    typeof inputSha256 === 'string' && /^[a-f0-9]{64}$/.test(inputSha256))) {
    return { id, status: 'unavailable' };
  }
  if (prior.inputSha256 !== current.inputSha256) return { id, status: 'input-change' };
  const cases = changedRows(prior.results, current.results);
  const pairs = changedRows(prior.pairedResults ?? [], current.pairedResults ?? []);
  return { id, status: cases.length || pairs.length ? 'result-change' : 'unchanged', cases, pairs };
}

async function loadRun(path) {
  const bytes = await readBoundedFile(path, 1024 * 1024);
  const run = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  if (run?.schemaVersion !== 1) throw new Error('Unsupported benchmark report version');
  return indexRows(run.suites);
}

try {
  const args = process.argv.slice(2);
  if (args.length !== 2) {
    throw new Error('Usage: node src/compare-benchmarks.js <before.json> <after.json>');
  }
  const [before, after] = await Promise.all(args.map(loadRun));
  const ids = [...new Set([...before.keys(), ...after.keys()])].sort();
  const suites = ids.map((id) => compareSuite(before.get(id), after.get(id)));
  process.stdout.write(JSON.stringify({ schemaVersion: 1, suites }, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
