import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { scanFixture } from './controlled-fixture.js';
import { readBoundedFile, saveReport } from './report-file.js';
import { reportPage } from './report-html.js';
import { renderReport } from './render-report.js';

const index = reportPage('IsAgentReady local scanner', `<h1>IsAgentReady local scanner</h1>
<p>Scan the HTML fixture configured by the operator.</p>
<form method="post" action="/reports"><button>Scan fixture</button></form>`, { formAction: "'self'" });

export function createLocalReportServer({ fixture, directory }) {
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
    if (request.method === 'GET' && request.url === '/') return send(200, index, 'text/html');

    try {
      if (request.method === 'POST' && request.url === '/reports') {
        if (request.headers.origin !== `http://${host}`) return send(403, 'Request origin denied.');
        if (scanning) return send(429, 'A fixture scan is already in progress.');
        scanning = true;
        try {
          const report = await scanFixture(fixture);
          const id = randomUUID();
          await saveReport(join(directory, id + '.json'), JSON.stringify(report, null, 2) + '\n');
          return response.writeHead(303, { location: '/reports/' + id }).end();
        } finally {
          scanning = false;
        }
      }
      const id = /^\/reports\/([a-f0-9-]{36})$/.exec(request.url)?.[1];
      if (request.method !== 'GET' || !id) return send(404, 'Report not found.');
      const bytes = await readBoundedFile(join(directory, id + '.json'), 256 * 1024);
      const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      return send(200, renderReport(report), 'text/html');
    } catch (error) {
      return send(error.code === 'ENOENT' && request.method === 'GET' ? 404 : 500,
        'Report operation failed.');
    }
  });
}
