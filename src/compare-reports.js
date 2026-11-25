import { comparisonHtml } from './comparison-html.js';
import { readBoundedFile } from './report-file.js';

const statuses = new Set(['pass', 'fail', 'not-applicable']);

function indexFindings(report) {
  if (report?.schemaVersion !== 1 || !Array.isArray(report.findings)) {
    throw new Error('Unsupported report format');
  }
  const indexed = new Map();
  for (const finding of report.findings) {
    if (typeof finding?.id !== 'string' || !finding.id ||
        !Number.isSafeInteger(finding.version) || finding.version < 1 ||
        !statuses.has(finding.status) || indexed.has(finding.id)) {
      throw new Error('Invalid or duplicate finding');
    }
    indexed.set(finding.id, finding);
  }
  return indexed;
}

async function readReport(path) {
  const bytes = await readBoundedFile(path, 256 * 1024);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function compare(before, after) {
  const previous = indexFindings(before);
  const current = indexFindings(after);
  const offline = before.scope === 'offline-static-html';
  const fixtures = before.scope === 'single-http-document' &&
    before.controlledFixture === true && after.controlledFixture === true;
  if (before.scope !== after.scope || (!offline && !fixtures)) {
    throw new Error('Comparison requires two offline reports or two controlled HTTP fixture reports');
  }

  const ids = [...new Set([...previous.keys(), ...current.keys()])].sort();
  const changes = [];
  for (const id of ids) {
    const oldFinding = previous.get(id);
    const newFinding = current.get(id);
    if (!oldFinding || !newFinding || oldFinding.version !== newFinding.version) {
      changes.push({ id, type: 'rule-set-change', beforeVersion: oldFinding?.version ?? null,
        afterVersion: newFinding?.version ?? null });
      continue;
    }
    const from = oldFinding.status;
    const to = newFinding.status;
    if (from === to) {
      const beforeObservation = oldFinding.evidence?.observation;
      const afterObservation = newFinding.evidence?.observation;
      if (typeof beforeObservation === 'string' && typeof afterObservation === 'string' &&
          beforeObservation !== afterObservation) {
        changes.push({ id, version: oldFinding.version, type: 'evidence-change',
          status: from, beforeObservation, afterObservation });
      }
      continue;
    }
    let type = 'applicability-change';
    if (from === 'pass' && to === 'fail') type = 'regression';
    if (from === 'fail' && to === 'pass') type = 'improvement';
    changes.push({ id, version: oldFinding.version, type, from, to });
  }
  return { schemaVersion: 1, scope: before.scope, changes };
}

try {
  const args = process.argv.slice(2);
  const html = args[0] === '--html';
  const paths = html ? args.slice(1) : args;
  if (paths.length !== 2) throw new Error('Usage: node src/compare-reports.js [--html] <before.json> <after.json>');
  const [before, after] = await Promise.all(paths.map(readReport));
  const comparison = compare(before, after);
  process.stdout.write(html ? comparisonHtml(comparison) : JSON.stringify(comparison, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
