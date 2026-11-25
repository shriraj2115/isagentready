import { inspectHtml } from './static-evidence.js';

export function buildStaticReport(body, { source } = {}) {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(body);
  return {
    schemaVersion: 1,
    scope: source ? 'single-http-document' : 'offline-static-html',
    ...(source && { source }),
    findings: inspectHtml(html),
  };
}
