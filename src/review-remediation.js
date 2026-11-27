import { isDeepStrictEqual } from 'node:util';
import { buildRemediationCandidate } from './remediation-candidate.js';
import { readBoundedFile } from './report-file.js';

const fraction = (value) => Number.isFinite(value) && value >= 0 && value <= 1;

async function readJson(path) {
  const bytes = await readBoundedFile(path, 1024 * 1024);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
}

function review(candidate, policy) {
  const { minHoldout, minCoverage, minBrierGain } = policy ?? {};
  if (policy?.version !== 1 || !Number.isSafeInteger(minHoldout) || minHoldout < 1 ||
      !fraction(minCoverage) || !fraction(minBrierGain) || minBrierGain === 0) {
    throw new Error('Invalid review policy');
  }
  const evaluation = candidate?.evaluation;
  if (candidate?.schemaVersion !== 1 || candidate.status !== 'candidate' ||
      !['synthetic', 'authorized-labeled'].includes(candidate.datasetSource) ||
      typeof candidate.datasetSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(candidate.datasetSha256) ||
      evaluation?.version !== 2) throw new Error('Unsupported candidate');
  const { total, predicted, abstained, allBaselineBrier, candidateWithFallbackBrier } = evaluation;
  if (!Number.isSafeInteger(total) || total < 1 ||
      !Number.isSafeInteger(predicted) || predicted < 0 || predicted > total ||
      abstained !== total - predicted || !fraction(allBaselineBrier) || !fraction(candidateWithFallbackBrier)) {
    throw new Error('Invalid candidate metrics');
  }

  const coverage = predicted / total;
  const brierGain = allBaselineBrier - candidateWithFallbackBrier;
  const reasons = [];
  if (candidate.datasetSource !== 'authorized-labeled') reasons.push('synthetic-data');
  if (total < minHoldout) reasons.push('holdout-too-small');
  if (coverage < minCoverage || predicted === 0) reasons.push('insufficient-coverage');
  if (brierGain < minBrierGain) reasons.push('insufficient-baseline-gain');

  return {
    schemaVersion: 1,
    decision: reasons.length ? 'hold' : 'meets-offline-thresholds',
    datasetSha256: candidate.datasetSha256,
    thresholds: { minHoldout, minCoverage, minBrierGain },
    metrics: { total, coverage, brierGain },
    reasons,
  };
}

try {
  if (process.argv.length !== 4 && process.argv.length !== 5) {
    throw new Error('Usage: node src/review-remediation.js <candidate.json> <policy.json> [dataset.json]');
  }
  const [candidatePath, policyPath, datasetPath] = process.argv.slice(2);
  const [candidate, policy] = await Promise.all([candidatePath, policyPath].map(readJson));
  const result = review(candidate, policy);
  let reproduction = 'unchecked';
  if (datasetPath) {
    const rebuilt = await buildRemediationCandidate(datasetPath);
    if (!isDeepStrictEqual(candidate, rebuilt)) {
      throw new Error('Candidate does not match the reproduced artifact');
    }
    reproduction = 'verified';
  }
  process.stdout.write(JSON.stringify({ ...result, reproduction }, null, 2) + '\n');
  if (result.reasons.length) process.exitCode = 2;
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
