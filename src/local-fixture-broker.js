import { createHash, timingSafeEqual } from 'node:crypto';
import { reportFile } from './filesystem-report-store.js';
import { addReportIntegrity } from './report-integrity.js';

const maxReportBytes = 256 * 1024;
const route = '/internal/fixture-jobs/';
const failureCodes = new Set(['fixture-changed', 'fixture-scan-failed']);
const bearerHash = (value) => createHash('sha256').update(value).digest();

function validateToken(token) {
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token ?? '')) {
    throw new Error('Fixture broker token must have 32 to 128 URL-safe characters.');
  }
}

export function createFixtureBroker(jobs, token) {
  validateToken(token);
  const expected = bearerHash('Bearer ' + token);
  return async (request, send) => {
    const json = (status, value) => send(status, JSON.stringify(value), 'application/json');
    if (!timingSafeEqual(expected, bearerHash(request.headers.authorization ?? ''))) {
      return json(401, { error: 'unauthorized' });
    }
    if (request.method !== 'POST') return json(405, { error: 'method-not-allowed' });
    const length = Number(request.headers['content-length'] ?? 0);
    if (request.headers['transfer-encoding'] || length > maxReportBytes + 1024) {
      return json(413, { error: 'invalid-body-size' });
    }
    try {
      if (request.url === route + 'claim') {
        if (length !== 0) return json(400, { error: 'invalid-claim' });
        const job = await jobs.claim();
        return job ? json(200, job) : send(204);
      }
      if (request.url !== route + 'finish') return json(404, { error: 'not-found' });

      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks));
      } catch {
        return json(400, { error: 'invalid-completion' });
      }
      const { id, lease_id, report, error } = payload ?? {};
      if (typeof id !== 'string' || typeof lease_id !== 'string' ||
          !reportFile.test(id + '.json') || !reportFile.test(lease_id + '.json')) {
        return json(400, { error: 'invalid-lease' });
      }
      let reportJson = null;
      if (error === null && report?.schemaVersion === 1 && report.scope === 'single-http-document' &&
          report.controlledFixture === true && Array.isArray(report.findings) && report.summary && report.assessment) {
        const { integrity, ...body } = report;
        reportJson = JSON.stringify(addReportIntegrity(body));
        if (Buffer.byteLength(reportJson) > maxReportBytes) return json(413, { error: 'report-too-large' });
      } else if (!failureCodes.has(error) || report !== null) {
        return json(400, { error: 'invalid-completion' });
      }
      const finished = await jobs.finish({ id, lease_id }, reportJson, error);
      return finished ? send(204) : json(409, { error: 'inactive-lease' });
    } catch {
      return json(503, { error: 'broker-unavailable' });
    }
  };
}

export function fixtureBrokerJobs(address, token) {
  validateToken(token);
  if (!/^http:\/\/127\.0\.0\.1:[0-9]{1,5}\/?$/.test(address)) {
    throw new Error('Fixture broker URL must be an IPv4 loopback HTTP address with a port.');
  }
  const origin = new URL(address).origin;
  async function post(action, body) {
    return fetch(origin + route + action, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    });
  }
  return {
    async claim() {
      const response = await post('claim');
      if (response.status === 204) return undefined;
      if (response.status === 200) return response.json();
      await response.body?.cancel();
      throw new Error('Fixture broker claim failed.');
    },
    async finish(job, reportJson, error) {
      const response = await post('finish', JSON.stringify({
        id: job.id, lease_id: job.lease_id, report: reportJson === null ? null : JSON.parse(reportJson), error,
      }));
      await response.body?.cancel();
      if (response.status === 204) return true;
      if (response.status === 409) return false;
      throw new Error('Fixture broker completion failed.');
    },
  };
}
