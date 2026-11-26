const MODEL = 'repair-outcome-beta-binomial-v1';
const keyFor = ({ ruleId, ruleVersion }) => JSON.stringify([ruleId, ruleVersion]);

export function trainRemediationModel(rows) {
  const counts = new Map();
  for (const row of rows) {
    const key = keyFor(row);
    const [successes, total] = counts.get(key) ?? [0, 0];
    counts.set(key, [successes + Number(row.improved), total + 1]);
  }
  return { model: MODEL, featureVersion: 1, counts: Object.fromEntries([...counts].sort()) };
}

/** Advisory only. Insufficient evidence falls back to the scanner's existing ordering. */
export function predictRemediation(model, feature) {
  if (model.model !== MODEL || model.featureVersion !== 1) return null;
  const entry = model.counts?.[keyFor(feature)];
  if (!Array.isArray(entry)) return null;
  const [successes, total] = entry;
  if (!Number.isSafeInteger(total) || total < 3 || !Number.isSafeInteger(successes) ||
      successes < 0 || successes > total) return null;
  return { probability: (successes + 1) / (total + 2), support: total };
}

export function evaluateRemediation(model, rows) {
  let predicted = 0;
  let candidateLoss = 0;
  let baselineLoss = 0;
  for (const row of rows) {
    const prediction = predictRemediation(model, row);
    if (!prediction) continue;
    predicted++;
    const label = Number(row.improved);
    candidateLoss += (prediction.probability - label) ** 2;
    baselineLoss += (0.5 - label) ** 2;
  }
  return {
    total: rows.length,
    predicted,
    candidateBrier: predicted ? candidateLoss / predicted : null,
    baselineBrier: predicted ? baselineLoss / predicted : null,
  };
}
