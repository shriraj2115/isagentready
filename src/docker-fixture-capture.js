import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { readBoundedFile } from './report-file.js';

const docker = promisify(execFile);
const composeFile = fileURLToPath(new URL('../compose.fixture-scanner.yml', import.meta.url));

export async function captureDockerFixture(body) {
  const uid = process.getuid?.();
  const gid = process.getgid?.();
  if (!uid || gid === undefined) throw new Error('Docker fixture capture requires a non-root POSIX user.');

  const directory = await mkdtemp(join(tmpdir(), 'iar-capture-'));
  const name = 'iar-capture-' + randomUUID();
  try {
    const input = join(directory, 'input');
    const output = join(directory, 'output');
    await mkdir(input, { mode: 0o700 });
    await mkdir(output, { mode: 0o700 });
    await writeFile(join(input, 'fixture.html'), body, { mode: 0o400 });

    try {
      await docker('docker', [
        'compose', '--env-file', '/dev/null', '-f', composeFile,
        'run', '--rm', '--name', name, '--no-deps', '--pull', 'never', '-T', '-i=false', 'scanner',
      ], {
        timeout: 15000,
        killSignal: 'SIGKILL',
        maxBuffer: 65536,
        env: { ...process.env, SCANNER_INPUT: input, SCANNER_OUTPUT: output, SCANNER_UID: uid, SCANNER_GID: gid },
      });
    } catch (error) {
      await docker('docker', ['rm', '-f', name], { timeout: 3000, killSignal: 'SIGKILL' }).catch(() => {});
      throw error;
    }

    const path = join(output, 'report.json');
    if (!(await lstat(path)).isFile()) throw new Error('Scanner did not return a regular report file.');
    const report = JSON.parse(await readBoundedFile(path, 256 * 1024));
    if (report?.schemaVersion !== 1 || report.scope !== 'single-http-document' || report.controlledFixture !== true ||
        !Array.isArray(report.findings) || !report.assessment || !report.summary) {
      throw new Error('Scanner did not return a controlled fixture report.');
    }
    return report;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
