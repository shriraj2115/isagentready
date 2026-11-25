import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

test('runs all controlled benchmark suites and preserves their detailed results', () => {
  const run = spawnSync(process.execPath, ['src/run-benchmarks.js'], { encoding: 'utf8', timeout: 10000 });
  assert.equal(run.status, 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.schemaVersion, 1);
  assert.deepEqual(result.suites.map(({ id }) => id),
    ['contact', 'privacy', 'discovery-pairs', 'price', 'price-profiles']);
  for (const { status, report } of result.suites) {
    assert.equal(status, 'pass');
    assert.equal(report.mismatches, 0);
    assert.ok(report.results.length > 0);
  }
  assert.equal(result.suites.at(-1).report.pairedResults.length, 6);
});

test('reports fixture mismatches and execution errors with distinct exit codes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-benchmarks-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'package.json'), '{"type":"module"}');
  const runner = join(directory, 'run-benchmarks.js');
  await copyFile('src/run-benchmarks.js', runner);
  for (const name of ['contact-suite', 'privacy-suite', 'discovery-pairs', 'price-suite', 'price-profiles']) {
    await writeFile(join(directory, `run-${name}.js`), "console.log('{}');");
  }
  const contact = join(directory, 'run-contact-suite.js');
  await writeFile(contact, "console.log('{\"mismatches\":1}'); process.exitCode = 2;");
  const run = () => spawnSync(process.execPath, [runner], { encoding: 'utf8', timeout: 10000 });
  const mismatch = run();
  assert.equal(mismatch.status, 2);
  assert.equal(JSON.parse(mismatch.stdout).suites[0].status, 'mismatch');

  await writeFile(contact, "console.log('invalid output');");
  await rm(join(directory, 'run-privacy-suite.js'));
  const error = run();
  assert.equal(error.status, 1);
  assert.deepEqual(JSON.parse(error.stdout).suites.slice(0, 2), [
    { id: 'contact', status: 'execution-error', detail: 'invalid-json' },
    { id: 'privacy', status: 'execution-error', detail: 1 },
  ]);
});
