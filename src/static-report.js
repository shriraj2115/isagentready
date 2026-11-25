import { inspectHtml } from './static-evidence.js';

export function buildStaticReport(body, { source, controlledFixture = false } = {}) {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(body);
  return {
    schemaVersion: 1,
    scope: source ? 'single-http-document' : 'offline-static-html',
    ...(controlledFixture && { controlledFixture: true }),
    ...(source && { source }),
    findings: inspectHtml(html),
  };
}
