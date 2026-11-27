import { once } from 'node:events';
import { createServer } from 'node:http';
import { requestDocument } from './http-transport.js';
import { readBoundedFile } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';
import { buildStaticReport } from './static-report.js';

export async function scanFixture(path) {
  return scanFixtureBytes(await readBoundedFile(path, MAX_DOCUMENT_BYTES));
}

export async function scanFixtureBytes(body) {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/fixture') {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body);
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const url = new URL(`http://127.0.0.1:${server.address().port}/fixture`);
    const response = await requestDocument(url, { address: '127.0.0.1', family: 4 }, AbortSignal.timeout(2000));
    return buildStaticReport(response.body, { source: response.url, controlledFixture: true });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}
