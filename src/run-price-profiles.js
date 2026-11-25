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
const mismatches = results.filter(({ matched }) => !matched).length;
process.stdout.write(JSON.stringify({
  suite: 'controlled-price-profiles', version: 2, results, mismatches,
}, null, 2) + '\n');
if (mismatches) process.exitCode = 2;
