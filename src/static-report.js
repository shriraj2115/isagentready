import { assessStaticFindings } from './static-assessment.js';
import { summarizeFindings } from './finding-summary.js';
import { inspectDocument } from './static-evidence.js';

export function buildStaticReport(body, { source, controlledFixture = false } = {}) {
  const html = new TextDecoder('utf-8', { fatal: true }).decode(body);
  const { findings, discovery, supplementalChecks } = inspectDocument(html);
  return {
    schemaVersion: 1,
    scope: source ? 'single-http-document' : 'offline-static-html',
    ...(controlledFixture && { controlledFixture: true }),
    ...(source && { source }),
    summary: summarizeFindings(findings),
    assessment: assessStaticFindings(findings),
    discovery,
    supplementalChecks,
    findings,
  };
}
