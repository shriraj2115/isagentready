import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';

test('local service scans, persists and reopens a report across a restart', { timeout: 10000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-local-reports-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const start = async () => {
    const processHandle = spawn(process.execPath, [
      'src/serve-fixture.js', 'test/fixtures/regression-baseline.html', directory,
    ]);
    const exited = once(processHandle, 'exit');
    const stop = async () => {
      processHandle.kill();
      await exited;
    };
    t.after(stop);
    const output = createInterface({ input: processHandle.stdout });
    const [url] = await Promise.race([
      once(output, 'line'),
      exited.then(([status]) => { throw new Error(`Server exited with status ${status}`); }),
    ]);
    return { url: new URL(url), stop };
  };

  const first = await start();
  const home = await fetch(first.url);
  assert.equal(home.status, 200);
  const emptyPage = await home.text();
  assert.match(emptyPage, /Scan fixture/);
  assert.match(emptyPage, /No saved reports yet/);
  assert.equal((await fetch(new URL('/reports', first.url), {
    method: 'POST', headers: { origin: 'https://outside.invalid' },
  })).status, 403);
  assert.deepEqual(await readdir(directory), []);

  const result = await fetch(new URL('/reports', first.url), {
    method: 'POST', headers: { origin: first.url.origin }, redirect: 'manual',
  });
  assert.equal(result.status, 303);
  const location = result.headers.get('location');
  assert.match(location, /^\/reports\/[0-9a-f-]{36}$/);
  assert.deepEqual(await readdir(directory), [location.split('/').at(-1) + '.json']);
  await first.stop();

  await writeFile(join(directory, 'notes.json'), '{}');
  const oldReportIds = Array.from({ length: 20 }, (_, index) =>
    `00000000-0000-0000-0000-${String(index + 1).padStart(12, '0')}`);
  for (const [index, id] of oldReportIds.entries()) {
    const path = join(directory, id + '.json');
    await writeFile(path, '{}');
    await utimes(path, index + 1, index + 1);
  }
  const restarted = await start();
  const history = await (await fetch(restarted.url)).text();
  assert.match(history, /Recent reports/);
  assert.ok(history.includes(`href="${location}"`));
  assert.equal([...history.matchAll(/href="\/reports\//g)].length, 20);
  assert.ok(history.indexOf(location) < history.indexOf(oldReportIds.at(-1)));
  assert.ok(!history.includes(oldReportIds[0]));
  assert.doesNotMatch(history, /notes\.json|No saved reports yet/);
  const report = await fetch(new URL(location, restarted.url));
  assert.equal(report.status, 200);
  assert.equal(report.headers.get('cache-control'), 'no-store');
  assert.match(await report.text(), /Score: 100 · Coverage: 100%/);
  assert.equal((await fetch(new URL('/reports/00000000-0000-0000-0000-000000000000', restarted.url))).status, 404);
  assert.equal((await fetch(new URL('/reports/unrecognized', restarted.url))).status, 404);
});
