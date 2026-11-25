import cases from '../benchmark/price-cases.json' with { type: 'json' };
import { verifyPriceTask } from './price-task.js';
import { runTaskSuite } from './run-task-suite.js';

const fixtures = cases.map(({ id, offers, expected }) => ({
  id, expected,
  html: `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', offers })}</script>`,
}));
runTaskSuite('controlled-price-discovery', fixtures, verifyPriceTask, { price: '49', priceCurrency: 'USD' });
