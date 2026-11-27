import { request } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { executeFixtureJob } from './fixture-job-worker.js';

function brokerRequest(socketPath, path, payload) {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  return new Promise((resolve, reject) => {
    const outgoing = request({
      socketPath, path, method: 'POST', signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, async (response) => {
      try {
        let bytes = 0;
        const chunks = [];
        for await (const chunk of response) {
          bytes += chunk.length;
          if (bytes > 8192) throw new Error('Broker response limit exceeded');
          chunks.push(chunk);
        }
        resolve({ status: response.statusCode, body: Buffer.concat(chunks).toString('utf8') });
      } catch (error) {
        reject(error);
      }
    });
    outgoing.on('error', reject);
    outgoing.end(body);
  });
}

async function run(socket, fixture) {
  const claim = await brokerRequest(socket, '/claim');
  if (claim.status === 204) return 'idle';
  if (claim.status !== 200) throw new Error('Fixture job claim failed');
  const job = JSON.parse(claim.body);
  const result = await executeFixtureJob(fixture, job);
  const payload = {
    id: job.id, leaseId: job.lease_id, ...result,
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(500);
    const finish = await brokerRequest(socket, '/finish', payload);
    if (finish.status === 409) return 'stale-lease';
    if (finish.status === 204) return result.error ? 'failed' : 'completed';
    if (finish.status !== 503) break;
  }
  throw new Error('Fixture job completion failed');
}

function printOutcome(outcome) {
  process.stdout.write(JSON.stringify({ outcome }) + '\n');
}

async function watch(socket, fixture) {
  const pollInterval = 500;
  const maxRetryInterval = 8000;
  const stop = new AbortController();
  const stopPolling = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    process.stderr.write('Fixture worker draining.\n');
  };
  process.on('SIGINT', stopPolling);
  process.on('SIGTERM', stopPolling);

  let retryInterval = 0;
  try {
    while (!stop.signal.aborted) {
      let outcome;
      try {
        outcome = await run(socket, fixture);
        if (retryInterval) process.stderr.write('Fixture broker recovered.\n');
        retryInterval = 0;
      } catch {
        if (!retryInterval) process.stderr.write('Fixture broker unavailable, retrying.\n');
        retryInterval = retryInterval ? Math.min(retryInterval * 2, maxRetryInterval) : pollInterval;
      }

      if (outcome && outcome !== 'idle') printOutcome(outcome);
      const delay = outcome === 'idle' ? pollInterval : retryInterval;
      if (delay && !stop.signal.aborted) {
        await sleep(delay, undefined, { signal: stop.signal });
      }
    }
  } catch (error) {
    if (error.name !== 'AbortError' || !stop.signal.aborted) throw error;
  } finally {
    process.off('SIGINT', stopPolling);
    process.off('SIGTERM', stopPolling);
  }
}

try {
  const [socket, fixture, mode, ...extra] = process.argv.slice(2);
  if (!socket || !fixture || (mode !== undefined && mode !== '--watch') || extra.length) {
    throw new Error('Usage: node src/run-brokered-fixture.js <socket> <fixture.html> [--watch]');
  }
  if (mode === '--watch') await watch(socket, fixture);
  else printOutcome(await run(socket, fixture));
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
