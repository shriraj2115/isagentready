import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('scans multiple local pages and groups independently observed failures', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-site-files-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const home = join(directory, 'index.html');
  const services = join(directory, 'services.html');
  const output = join(directory, 'site.json');
  await writeFile(home, '<html lang="en"><head><title>Home</title></head><main>Home</main>');
  await writeFile(services, '<html lang="en"><main>Services</main>');
  const inspect = (...args) => spawnSync(process.execPath, ['src/inspect-site-files.js', ...args], {
    encoding: 'utf8', timeout: 5000,
  });

  const result = inspect(output, home, services);
  assert.equal(result.status, 0, result.stderr);
  const bytes = await readFile(output);
  const site = JSON.parse(bytes);
  assert.equal(site.scope, 'local-html-page-set');
  assert.equal(site.pageCount, 2);
  assert.equal(site.assessment, undefined);
  assert.deepEqual(site.pages.map(({ document, report }) => [document, report.scope]),
    [[home, 'offline-static-html'], [services, 'offline-static-html']]);
  assert.deepEqual(site.issues.map(({ ruleId, affectedPages }) => [ruleId, affectedPages]),
    [['meta-description', 2], ['document-title', 1]]);
  assert.deepEqual(site.issues[0].occurrences.map(({ document, observation }) => [document, observation]),
    [[home, 'missing-or-empty'], [services, 'missing-or-empty']]);
  assert.equal(inspect(output, home, services).status, 1);
  assert.deepEqual(await readFile(output), bytes);

  const unused = join(directory, 'unused.json');
  const alias = join(directory, 'alias.html');
  await symlink(home, alias);
  assert.match(inspect(unused, home, alias).stderr, /distinct file/);
  assert.match(inspect(unused, home, directory).stderr, /regular HTML file/);
  assert.match(inspect(unused, home).stderr, /Usage/);
  assert.match(inspect(unused, ...Array(21).fill(home)).stderr, /up to 20/);
  await writeFile(services, Buffer.from([0xff]));
  assert.equal(inspect(unused, home, services).status, 1);
  await assert.rejects(readFile(unused), { code: 'ENOENT' });
});
