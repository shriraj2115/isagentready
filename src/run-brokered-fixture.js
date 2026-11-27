import { request } from 'node:http';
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
  const finish = await brokerRequest(socket, '/finish', {
    id: job.id, leaseId: job.lease_id, ...result,
  });
  if (finish.status === 409) return 'stale-lease';
  if (finish.status !== 204) throw new Error('Fixture job completion failed');
  return result.error ? 'failed' : 'completed';
}

try {
  if (process.argv.length !== 4) throw new Error('Usage: node src/run-brokered-fixture.js <socket> <fixture.html>');
  const [socket, fixture] = process.argv.slice(2);
  process.stdout.write(JSON.stringify({ outcome: await run(socket, fixture) }) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
