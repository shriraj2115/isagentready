import { benchmarkFingerprint } from './benchmark-fingerprint.js';
import pairs from '../benchmark/price-pairs.json' with { type: 'json' };
import cases from '../benchmark/price-profiles.json' with { type: 'json' };
import { comparePriceProfiles } from './price-task.js';

const target = { price: '49', priceCurrency: 'USD' };
const results = cases.map(({ id, text, price, currency, expected, expectedAgreement }) => {
  const structured = JSON.stringify({
    '@type': 'Product', offers: { '@type': 'Offer', price, priceCurrency: currency },
  });
  const html = `<script type="application/ld+json">${structured}</script><body>${text}</body>`;
  const outcome = comparePriceProfiles(html, target);
  return { id, ...outcome,
    matched: outcome.text === expected[0] && outcome.structured === expected[1] &&
      outcome.agreement === expectedAgreement };
});
const byId = new Map(results.map((result) => [result.id, result]));
const pairedResults = pairs.map(({ id, before, after, expected }) => {
  const prior = byId.get(before);
  const current = byId.get(after);
  if (!prior || !current) throw new Error(`Unknown price profile case in pair ${id}`);
  const successes = (result) => Number(result.text === 'success') + Number(result.structured === 'success');
  const change = successes(current) - successes(prior);
  let transition = 'unchanged';
  if (change > 0) transition = 'repair';
  else if (change < 0) transition = 'regression';
  else if (prior.agreement !== 'agree' && current.agreement === 'agree') transition = 'agreement-only';
  else if (prior.text !== current.text || prior.structured !== current.structured ||
      prior.agreement !== current.agreement) transition = 'changed-outcome';
  return { id, before, after, transition, matched: transition === expected };
});
const mismatches = [...results, ...pairedResults].filter(({ matched }) => !matched).length;
process.stdout.write(JSON.stringify({
  suite: 'controlled-price-profiles', version: 3, inputSha256: benchmarkFingerprint({ cases, pairs, target }), results, pairedResults, mismatches,
}, null, 2) + '\n');
if (mismatches) process.exitCode = 2;
