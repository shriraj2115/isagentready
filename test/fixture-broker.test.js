import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { startFixtureBroker } from '../src/fixture-broker.js';

function call(socketPath, path, body = '', method = 'POST') {
  return new Promise((resolve, reject) => {
    const client = request({
      socketPath, path, method, headers: { 'content-length': Buffer.byteLength(body) },
    }, (response) => {
      response.resume();
      response.on('end', () => resolve(response.statusCode));
      response.on('error', reject);
    });
    client.on('error', reject);
    client.end(body);
  });
}

test('broker uses a private socket and rejects invalid results before job completion', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-broker-'));
  const socket = join(directory, 'worker.sock');
  const shared = join(directory, 'shared');
  await mkdir(shared);
  await chmod(shared, 0o755);
  const job = {
    id: '0a000000-0000-0000-0000-000000000000',
    lease_id: '0b000000-0000-0000-0000-000000000000',
    fixture_sha256: '0'.repeat(64),
  };
  let completions = 0;
  const jobs = {
    claim: async () => job,
    finish: async (claimed, report, error) => {
      assert.deepEqual(claimed, { id: job.id, lease_id: job.lease_id });
      assert.equal(report, null);
      assert.equal(error, 'fixture-changed');
      return ++completions === 1;
    },
  };
  t.after(() => rm(directory, { recursive: true, force: true }));
  const startAndStop = async (path) => (await startFixtureBroker(jobs, path))();
  await assert.rejects(startAndStop(join(shared, 'worker.sock')), /owner-only directory/);
  await assert.rejects(startAndStop('relative.sock'), /absolute/);
  const stop = await startFixtureBroker(jobs, socket);
  try {
    assert.equal((await stat(socket)).mode & 0o777, 0o600);
    assert.equal(await call(socket, '/claim', '', 'GET'), 404);
    assert.equal(await call(socket, '/claim', '{}'), 400);
    assert.equal(await call(socket, '/claim'), 200);
    assert.equal(await call(socket, '/finish', ' '.repeat(256 * 1024 + 1)), 400);
    assert.equal(await call(socket, '/finish', '{'), 400);
    assert.equal(await call(socket, '/finish', JSON.stringify({
      id: job.id, leaseId: job.lease_id, report: null, error: 'unrecognized-error',
    })), 400);
    assert.equal(await call(socket, '/finish', JSON.stringify({
      id: job.id, leaseId: job.lease_id, report: { scope: 'offline-static-html' }, error: null,
    })), 400);
    assert.equal(completions, 0);
    const result = JSON.stringify({ id: job.id, leaseId: job.lease_id, report: null, error: 'fixture-changed' });
    assert.equal(await call(socket, '/finish', result), 204);
    assert.equal(await call(socket, '/finish', result), 409);
    assert.equal(completions, 2);
  } finally {
    await stop();
  }
  await assert.rejects(stat(socket), { code: 'ENOENT' });
});
