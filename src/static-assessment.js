export const supplementalRuleVersions = Object.freeze({
  'image-alt-coverage': 1,
  'robots-noindex': 1,
  'open-graph-basics': 1,
  'viewport-meta': 1,
});

const ruleVersions = new Map([
  ['document-language', 1], ['document-title', 1], ['meta-description', 1],
  ['canonical-declaration', 1], ['json-ld-syntax', 1], ['main-landmark', 1],
]);
const optional = new Set(['canonical-declaration', 'json-ld-syntax']);

export function staticRuleApplicability(id, version) {
  if (!ruleVersions.has(id) || ruleVersions.get(id) !== version) return undefined;
  return optional.has(id) ? 'conditional' : 'always';
}

export function assessStaticFindings(findings) {
  const byRule = new Map();
  for (const finding of findings) {
    if (!ruleVersions.has(finding.id)) continue;
    byRule.set(finding.id, byRule.has(finding.id) ? null : finding);
  }

  let passed = 0;
  let evaluated = 0;
  let excluded = 0;
  const blockers = [];
  for (const [id, version] of ruleVersions) {
    const finding = byRule.get(id);
    if (!finding || finding.version !== version) {
      const reason = finding ? 'unsupported-version' : byRule.has(id) ? 'duplicate-evidence' : 'missing-evidence';
      blockers.push({ id, reason });
      continue;
    }
    const { status } = finding;
    if (status === 'not-applicable' && staticRuleApplicability(id, version) === 'conditional') excluded++;
    else if (status === 'pass' || status === 'fail') evaluated++;
    else blockers.push({ id, reason: 'unevaluated-status' });
    if (status === 'pass') passed++;
  }

  const applicable = ruleVersions.size - excluded;
  const complete = evaluated === applicable;
  return {
    methodology: 'static-foundation-v1',
    applicable,
    evaluated,
    excluded,
    coveragePercent: Math.round(100 * evaluated / applicable),
    ...(!complete && { blockers }),
    score: complete ? Math.round(100 * passed / applicable) : null,
  };
}
