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

export function evaluateRemediation(model, rows, trainingRows) {
  const successes = trainingRows.filter(({ improved }) => improved).length;
  const baselineProbability = (successes + 1) / (trainingRows.length + 2);
  let predicted = 0;
  let coveredLoss = 0;
  let coveredBaselineLoss = 0;
  let fallbackLoss = 0;
  let allBaselineLoss = 0;

  for (const row of rows) {
    const prediction = predictRemediation(model, row);
    const label = Number(row.improved);
    const baselineLoss = (baselineProbability - label) ** 2;
    const loss = prediction ? (prediction.probability - label) ** 2 : baselineLoss;
    allBaselineLoss += baselineLoss;
    fallbackLoss += loss;
    if (prediction) {
      predicted++;
      coveredLoss += loss;
      coveredBaselineLoss += baselineLoss;
    }
  }
  return {
    version: 2,
    total: rows.length,
    predicted,
    abstained: rows.length - predicted,
    baselineProbability,
    candidateBrier: predicted ? coveredLoss / predicted : null,
    baselineBrier: predicted ? coveredBaselineLoss / predicted : null,
    candidateWithFallbackBrier: rows.length ? fallbackLoss / rows.length : null,
    allBaselineBrier: rows.length ? allBaselineLoss / rows.length : null,
  };
}
