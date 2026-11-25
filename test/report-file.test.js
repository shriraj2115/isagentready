import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readBoundedFile, saveReport } from '../src/report-file.js';

test('concurrent saves publish one complete report and clean temporary files', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-report-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, 'report.json');
  const payloads = ['{"id":1}', '{"id":2}'];
  const results = await Promise.allSettled(payloads.map((payload) => saveReport(path, payload)));
  const winner = results.findIndex(({ status }) => status === 'fulfilled');
  assert.notEqual(winner, -1);
  assert.equal(results[1 - winner].reason?.code, 'EEXIST');
  assert.equal(await readFile(path, 'utf8'), payloads[winner]);
  assert.deepEqual(await readdir(directory), ['report.json']);
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o077, 0);
  assert.equal((await readBoundedFile(path, 8)).length, 8);
  await assert.rejects(readBoundedFile(path, 7), RangeError);
});
