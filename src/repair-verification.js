import { reportDigest } from './report-integrity.js';
import { compareReports } from './report-comparison.js';

export function verifyRepairHandoff(handoff, before, after) {
  if (![1, 2].includes(handoff?.schemaVersion) || handoff.scope !== 'single-document-static-html' ||
      typeof handoff.reportId !== 'string' || !handoff.reportId || !Array.isArray(handoff.tasks)) {
    throw new Error('Unsupported repair handoff');
  }
  const fingerprinted = handoff.schemaVersion === 2;
  if (fingerprinted && handoff.baselineSha256 !== reportDigest(before)) {
    throw new Error('The original report does not match the repair handoff baseline');
  }
  const comparison = compareReports(before, after);
  const originalFailures = new Map(before.findings.filter(({ status }) => status === 'fail')
    .map(({ id, version }) => [id, version]));
  const current = new Map(after.findings.map((finding) => [finding.id, finding]));
  const seen = new Set();
  const summary = { verified: 0, failing: 0, unverified: 0 };
  const tasks = handoff.tasks.map((task) => {
    const { ruleId, ruleVersion } = task ?? {};
    if (!originalFailures.has(ruleId) || originalFailures.get(ruleId) !== ruleVersion || seen.has(ruleId)) {
      throw new Error('Each repair task must match a distinct failed rule in the original report');
    }
    seen.add(ruleId);
    const finding = current.get(ruleId);
    let outcome = 'unverified';
    let reason;
    if (!finding) reason = 'rule-missing';
    else if (finding.version !== ruleVersion) reason = 'rule-version-changed';
    else if (finding.status === 'not-applicable') reason = 'rule-no-longer-applicable';
    else outcome = finding.status === 'pass' ? 'verified' : 'failing';
    summary[outcome]++;
    return { ruleId, ruleVersion, outcome, ...(reason && { reason }) };
  });
  return {
    schemaVersion: 1,
    scope: 'single-document-static-html',
    baselineReportId: handoff.reportId,
    baselineMatch: fingerprinted ? 'content-digest' : 'failed-rules-only',
    targetIdentity: 'operator-supplied',
    summary,
    regressions: comparison.changes.filter(({ type }) => type === 'regression').map(({ id }) => id),
    tasks,
  };
}
