const ruleVersions = new Map([
  ['document-language', 1], ['document-title', 1], ['meta-description', 1],
  ['canonical-declaration', 1], ['json-ld-syntax', 1], ['main-landmark', 1],
]);
const optional = new Set(['canonical-declaration', 'json-ld-syntax']);

export function assessStaticFindings(findings) {
  const byRule = new Map();
  for (const finding of findings) {
    if (!ruleVersions.has(finding.id)) continue;
    byRule.set(finding.id, byRule.has(finding.id) ? null : finding);
  }

  let passed = 0;
  let evaluated = 0;
  let excluded = 0;
  for (const [id, finding] of byRule) {
    if (!finding || finding.version !== ruleVersions.get(id)) continue;
    const { status } = finding;
    if (status === 'not-applicable' && optional.has(id)) excluded++;
    if (status === 'pass' || status === 'fail') evaluated++;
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
    score: complete ? Math.round(100 * passed / applicable) : null,
  };
}
