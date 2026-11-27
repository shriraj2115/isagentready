import { addReportIntegrity, verifyReportIntegrity } from './report-integrity.js';
import { comparisonHtml } from './comparison-html.js';
import { compareReports } from './report-comparison.js';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { scanFixture } from './controlled-fixture.js';
import { filesystemReportStore, reportFile } from './filesystem-report-store.js';
import { reportPage } from './report-html.js';
import { renderReport } from './render-report.js';

async function renderIndex(recent) {
  const items = recent.map(({ id, saved }) => {
    const timestamp = new Date(saved).toISOString();
    return `<li><a href="/reports/${id}">Report ${id.slice(0, 8)}</a> <time datetime="${timestamp}">${timestamp}</time></li>`;
  });
  const history = items.length ? `<ul>${items.join('')}</ul>` : '<p>No saved reports yet.</p>';
  const options = recent.map(({ id, saved }) =>
    `<option value="${id}">${new Date(saved).toISOString()} · ${id.slice(0, 8)}</option>`).join('');
  const compareForm = recent.length >= 2 ? `<form method="get" action="/compare">
<label>Before <select name="before" required><option value="">Select report</option>${options}</select></label>
<label>After <select name="after" required><option value="">Select report</option>${options}</select></label>
<button>Compare reports</button></form>` : '';
  return reportPage('IsAgentReady local scanner', `<h1>IsAgentReady local scanner</h1>
<p>Scan the HTML fixture configured by the operator.</p>
<form method="post" action="/reports"><button>Scan fixture</button></form>
<section aria-labelledby="history"><h2 id="history">Recent reports</h2>${history}${compareForm}</section>`,
  { formAction: "'self'" });
}

async function loadReport(store, id) {
  const bytes = await store.read(id);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  verifyReportIntegrity(report);
  return report;
}

export function createLocalReportServer({ fixture, directory, store = filesystemReportStore(directory) }) {
  let scanning = false;
  return createServer(async (request, response) => {
    const host = `127.0.0.1:${request.socket.localPort}`;
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'");
    const send = (status, content, type = 'text/plain') => {
      response.writeHead(status, { 'content-type': type + '; charset=utf-8' }).end(content);
    };
    if (request.headers.host !== host) return send(421, 'Use the local scanner address.');

    if (request.url.startsWith('/v1/')) {
      const id = request.url.startsWith('/v1/reports/')
        ? reportFile.exec(request.url.slice('/v1/reports/'.length) + '.json')?.[1] : undefined;
      if (!id) return send(404, '{"error":"not-found"}', 'application/json');
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return send(405, '{"error":"method-not-allowed"}', 'application/json');
      }
      try {
        const report = await loadReport(store, id);
        return send(200, JSON.stringify(report), 'application/json');
      } catch (error) {
        if (error.code === 'ENOENT') return send(404, '{"error":"not-found"}', 'application/json');
        return send(500, '{"error":"report-unavailable"}', 'application/json');
      }
    }

    try {
      if (request.method === 'GET' && request.url === '/') {
        return send(200, await renderIndex(await store.list()), 'text/html');
      }
      if (request.method === 'POST' && request.url === '/reports') {
        if (request.headers.origin !== `http://${host}`) return send(403, 'Request origin denied.');
        if (scanning) return send(429, 'A fixture scan is already in progress.');
        scanning = true;
        try {
          const report = addReportIntegrity(await scanFixture(fixture));
          const id = randomUUID();
          await store.save(id, JSON.stringify(report, null, 2) + '\n');
          return response.writeHead(303, { location: '/reports/' + id }).end();
        } finally {
          scanning = false;
        }
      }
      if (request.method === 'GET' && request.url.startsWith('/compare?')) {
        const query = new URLSearchParams(request.url.slice('/compare?'.length));
        const ids = ['before', 'after'].map((key) => query.get(key));
        if (query.size !== 2 || ids.some((id) => !reportFile.test(id + '.json'))) {
          return send(400, 'Select two saved reports.');
        }
        const [before, after] = await Promise.all(ids.map((id) => loadReport(store, id)));
        return send(200, comparisonHtml(compareReports(before, after)), 'text/html');
      }
      const path = request.url.startsWith('/reports/') ? request.url.slice('/reports/'.length) : '';
      const download = path.endsWith('.json');
      const id = reportFile.exec(download ? path : path + '.json')?.[1];
      if (request.method !== 'GET' || !id) return send(404, 'Report not found.');
      const report = await loadReport(store, id);
      if (download) {
        response.setHeader('content-disposition', `attachment; filename="isagentready-${id}.json"`);
        return send(200, JSON.stringify(report, null, 2) + '\n', 'application/json');
      }
      return send(200, renderReport(report, { downloadUrl: `/reports/${id}.json` }), 'text/html');
    } catch (error) {
      return send(error.code === 'ENOENT' && request.method === 'GET' ? 404 : 500,
        'Report operation failed.');
    }
  });
}
