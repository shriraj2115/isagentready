import { once } from 'node:events';
import { createServer } from 'node:http';
import { requestDocument } from './http-transport.js';
import { readBoundedFile, saveReport } from './report-file.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';
import { buildStaticReport } from './static-report.js';

async function scanFixture(path) {
  const body = await readBoundedFile(path, MAX_DOCUMENT_BYTES);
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

try {
  if (process.argv.length !== 4) {
    throw new Error('Usage: node src/scan-controlled-fixture.js <utf8-html-file> <report.json>');
  }
  const report = await scanFixture(process.argv[2]);
  await saveReport(process.argv[3], JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
