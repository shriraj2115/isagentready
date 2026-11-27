import { once } from 'node:events';
import { chmod, lstat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, isAbsolute } from 'node:path';
import { renderReport } from './render-report.js';
import { verifyReportIntegrity } from './report-integrity.js';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const workerErrors = new Set(['fixture-changed', 'fixture-scan-failed']);
const maxBodyBytes = 256 * 1024;
const maxRequests = { '/claim': 1, '/finish': 2 };

function validResult(result) {
  if (typeof result?.id !== 'string' || !uuid.test(result.id) ||
      typeof result.leaseId !== 'string' || !uuid.test(result.leaseId)) return false;
  if (result.report === null) return workerErrors.has(result.error);
  if (result.error !== null || result.report?.scope !== 'single-http-document' ||
      result.report.controlledFixture !== true || !result.report.integrity) return false;
  verifyReportIntegrity(result.report);
  renderReport(result.report);
  return true;
}

export async function startFixtureBroker(jobs, socketPath) {
  if (!isAbsolute(socketPath)) throw new Error('Use an absolute fixture broker socket path');
  const parent = await lstat(dirname(socketPath));
  if (!parent.isDirectory() || parent.uid !== process.getuid() || (parent.mode & 0o077) !== 0) {
    throw new Error('Fixture broker socket requires an owner-only directory');
  }

  const inFlight = { '/claim': 0, '/finish': 0 };
  const rejected = { '/claim': 0, '/finish': 0 };
  const server = createServer({
    headersTimeout: 3000, requestTimeout: 5000, connectionsCheckingInterval: 1000,
  }, async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(body === undefined ? undefined : JSON.stringify(body));
    };
    const path = request.url;
    if (request.method !== 'POST' || !Object.hasOwn(maxRequests, path)) {
      return send(404, { error: 'not-found' });
    }
    const length = Number(request.headers['content-length'] ?? 0);
    if (request.headers['transfer-encoding'] || length > maxBodyBytes ||
        (path === '/claim' && length !== 0)) return send(400, { error: 'invalid-body' });

    if (inFlight[path] >= maxRequests[path]) {
      rejected[path] += 1;
      return send(503, { error: 'broker-busy' });
    }
    inFlight[path] += 1;
    try {
      if (path === '/claim') {
        const job = await jobs.claim();
        return job ? send(200, job) : send(204);
      }

      let result;
      try {
        const chunks = [];
        for await (const chunk of request) chunks.push(chunk);
        result = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        if (!validResult(result)) return send(400, { error: 'invalid-result' });
      } catch {
        return send(400, { error: 'invalid-result' });
      }
      const reportJson = result.report === null ? null : JSON.stringify(result.report);
      const finished = await jobs.finish({ id: result.id, lease_id: result.leaseId }, reportJson, result.error);
      return finished ? send(204) : send(409, { error: 'stale-lease' });
    } catch {
      return send(500, { error: 'broker-unavailable' });
    } finally {
      inFlight[path] -= 1;
    }
  });
  const stop = () => new Promise((resolve) => server.close(resolve));
  server.listen(socketPath);
  await once(server, 'listening');
  try {
    await chmod(socketPath, 0o600);
  } catch (error) {
    await stop();
    throw error;
  }
  const activity = (path) => ({ inFlight: inFlight[path], limit: maxRequests[path], rejected: rejected[path] });
  return {
    close: stop,
    snapshot: () => ({ claim: activity('/claim'), finish: activity('/finish') }),
  };
}
