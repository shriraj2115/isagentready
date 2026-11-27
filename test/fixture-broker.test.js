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
  const startAndStop = async (path) => (await startFixtureBroker(jobs, path)).close();
  await assert.rejects(startAndStop(join(shared, 'worker.sock')), /owner-only directory/);
  await assert.rejects(startAndStop('relative.sock'), /absolute/);
  const { close } = await startFixtureBroker(jobs, socket);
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
    await close();
  }
  await assert.rejects(stat(socket), { code: 'ENOENT' });
});

test('broker bounds claims and finishes independently and reopens capacity', { timeout: 8000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'iar-broker-capacity-'));
  const socket = join(directory, 'worker.sock');
  const claimStarted = Promise.withResolvers();
  const finishesStarted = Promise.withResolvers();
  const release = Promise.withResolvers();
  let finishes = 0;
  const broker = await startFixtureBroker({
    async claim() {
      claimStarted.resolve();
      await release.promise;
    },
    async finish() {
      finishes += 1;
      if (finishes === 2) finishesStarted.resolve();
      await release.promise;
      return true;
    },
  }, socket);
  t.after(async () => {
    release.resolve();
    await broker.close();
    await rm(directory, { recursive: true, force: true });
  });

  const result = JSON.stringify({
    id: '0a000000-0000-0000-0000-000000000000',
    leaseId: '0b000000-0000-0000-0000-000000000000',
    report: null, error: 'fixture-changed',
  });
  const pending = Promise.all([call(socket, '/claim'), call(socket, '/finish', result), call(socket, '/finish', result)]);
  await Promise.race([Promise.all([claimStarted.promise, finishesStarted.promise]), pending]);
  assert.equal(await call(socket, '/claim'), 503);
  assert.equal(await call(socket, '/finish', result), 503);
  assert.deepEqual(broker.snapshot(), {
    claim: { inFlight: 1, limit: 1, rejected: 1 },
    finish: { inFlight: 2, limit: 2, rejected: 1 },
  });
  assert.equal(finishes, 2);
  release.resolve();
  assert.deepEqual(await pending, [204, 204, 204]);
  assert.equal(await call(socket, '/claim'), 204);
  assert.equal(await call(socket, '/finish', result), 204);
  assert.deepEqual(broker.snapshot(), {
    claim: { inFlight: 0, limit: 1, rejected: 1 },
    finish: { inFlight: 0, limit: 2, rejected: 1 },
  });
});
