import cases from '../benchmark/price-profiles.json' with { type: 'json' };
import { verifyPriceTask, verifyTextPriceTask } from './price-task.js';

const target = { price: '49', priceCurrency: 'USD' };
const results = cases.map(({ id, text, price, currency, expected }) => {
  const structured = JSON.stringify({
    '@type': 'Product', offers: { '@type': 'Offer', price, priceCurrency: currency },
  });
  const html = `<script type="application/ld+json">${structured}</script><body>${text}</body>`;
  const textOutcome = verifyTextPriceTask(html, target);
  const structuredOutcome = verifyPriceTask(html, target);
  return { id, text: textOutcome, structured: structuredOutcome,
    matched: textOutcome === expected[0] && structuredOutcome === expected[1] };
});
const mismatches = results.filter(({ matched }) => !matched).length;
process.stdout.write(JSON.stringify({
  suite: 'controlled-price-profiles', version: 1, results, mismatches,
}, null, 2) + '\n');
if (mismatches) process.exitCode = 2;
