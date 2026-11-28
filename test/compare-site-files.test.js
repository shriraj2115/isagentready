import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('compares local snapshots by page identity and preserves regression output', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-compare-site-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = fileURLToPath(new URL('../src/', import.meta.url));
  const run = (script, ...args) => spawnSync(process.execPath, [join(source, script + '.js'), ...args], {
    cwd: directory, encoding: 'utf8', timeout: 5000,
  });
  const valid = '<html lang="en"><title>Example</title><meta name="description" content="Example description"><main>Example</main>';
  const withoutTitle = valid.replace('<title>Example</title>', '');
  const save = (name, html) => writeFile(join(directory, name), html);
  await Promise.all([
    save('fixed.html', withoutTitle), save('regressed.html', valid),
    save('unchanged.html', valid), save('retired.html', valid),
  ]);
  const initial = run('inspect-site-files', 'before.json', 'fixed.html', 'regressed.html', 'unchanged.html', 'retired.html');
  assert.equal(initial.status, 0, initial.stderr);
  await Promise.all([save('fixed.html', valid), save('regressed.html', withoutTitle), save('new.html', valid)]);
  const rescan = run('inspect-site-files', 'after.json', 'new.html', 'unchanged.html', 'regressed.html', 'fixed.html');
  assert.equal(rescan.status, 0, rescan.stderr);

  const comparison = run('compare-site-files', '--fail-on-regression', 'before.json', 'after.json');
  assert.equal(comparison.status, 2, comparison.stderr);
  const result = JSON.parse(comparison.stdout);
  assert.deepEqual(result.summary, { comparedPages: 3, unchangedPages: 1, improvements: 1, regressions: 1 });
  assert.deepEqual(result.added, ['new.html']);
  assert.deepEqual(result.removed, ['retired.html']);
  assert.deepEqual(result.pages.map(({ document, changes }) => [document, changes[0]?.type]), [
    ['fixed.html', 'improvement'], ['regressed.html', 'regression'], ['unchanged.html', undefined],
  ]);
  assert.equal(run('compare-site-files', 'before.json', 'after.json').status, 0);
  assert.equal(run('compare-site-files', '--fail-on-regression', 'before.json', 'before.json').status, 0);
  assert.match(run('compare-site-files').stderr, /Usage/);

  const invalid = JSON.parse(await readFile(join(directory, 'after.json')));
  invalid.pages[0].document = invalid.pages[1].document;
  await save('invalid.json', JSON.stringify(invalid));
  const duplicate = run('compare-site-files', 'before.json', 'invalid.json');
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /duplicate document/);
});
