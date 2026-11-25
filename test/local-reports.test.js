import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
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
  assert.match(await home.text(), /Scan fixture/);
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

  const restarted = await start();
  const report = await fetch(new URL(location, restarted.url));
  assert.equal(report.status, 200);
  assert.equal(report.headers.get('cache-control'), 'no-store');
  assert.match(await report.text(), /Score: 100 · Coverage: 100%/);
  assert.equal((await fetch(new URL('/reports/00000000-0000-0000-0000-000000000000', restarted.url))).status, 404);
  assert.equal((await fetch(new URL('/reports/unrecognized', restarted.url))).status, 404);
});
