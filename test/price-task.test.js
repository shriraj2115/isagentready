import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { verifyPriceTask } from '../src/price-task.js';

const target = { price: 49, priceCurrency: 'USD' };

test('price suite verifies labeled outcomes through the command line', () => {
  const result = spawnSync(process.execPath, ['src/run-price-suite.js'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const suite = JSON.parse(result.stdout);
  assert.equal(suite.mismatches, 0);
  assert.deepEqual(suite.results.map(({ actual }) => actual),
    ['success', 'success', 'mismatch', 'ambiguous', 'missing', 'missing']);
});

test('price baseline rejects invalid expected values and ignores inert or malformed data', () => {
  const valid = '<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer","price":49,"priceCurrency":"USD"}}</script>';
  assert.equal(verifyPriceTask(valid, target), 'success');
  assert.equal(verifyPriceTask('<template>' + valid + '</template>', target), 'missing');
  assert.equal(verifyPriceTask('<script type="application/ld+json">{</script>', target), 'missing');
  assert.equal(verifyPriceTask('<script type="application/ld+json">{}</script>', target), 'missing');
  assert.throws(() => verifyPriceTask('', { price: -1, priceCurrency: 'USD' }), TypeError);
  assert.throws(() => verifyPriceTask('x'.repeat(262145), target), RangeError);
});

test('reads arrays and nested graph containers without treating unrelated offers as products', () => {
  const script = (value) => `<script type="application/ld+json">${JSON.stringify(value)}</script>`;
  const offer = { '@type': 'Offer', ...target };
  const product = { '@type': 'Product', offers: offer };
  assert.equal(verifyPriceTask(script([offer, { '@graph': [{ '@graph': [product] }] }]), target), 'success');
  assert.equal(verifyPriceTask(script([null, 1, offer, { unrelated: product }]), target), 'missing');
  const different = { ...product, offers: { ...offer, priceCurrency: 'EUR' } };
  for (const products of [[product, different], [different, product]]) {
    assert.equal(verifyPriceTask(script({ '@graph': products }), target), 'ambiguous');
  }
  assert.equal(verifyPriceTask(script(product) + script(different), target), 'ambiguous');
  assert.equal(verifyPriceTask(script({ '@graph': [product, product] }), target), 'success');
});
