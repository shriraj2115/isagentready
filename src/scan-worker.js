import { MIMEType } from 'node:util';
import { fetchCrawlerDocument } from './http-transport.js';
import { buildStaticReport } from './static-report.js';

/** Internal acquisition-to-report boundary for the isolated scanner worker. */
export async function scanDocument(input, { signal } = {}) {
  const { url, contentType, body } = await fetchCrawlerDocument(input, { signal });
  signal?.throwIfAborted();
  // Static inspection supports UTF-8 only. Reject explicitly different
  // encodings so the report does not describe incorrectly decoded content.
  const charset = new MIMEType(contentType).params.get('charset');
  if (charset !== null && charset.toLowerCase() !== 'utf-8') {
    throw new Error('Unsupported document charset');
  }
  // URLs can embed tokens or personal information in both query and path.
  return buildStaticReport(body, { source: new URL(url).origin });
}
