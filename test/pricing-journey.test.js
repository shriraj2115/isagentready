import test from 'node:test';
import assert from 'node:assert/strict';
import capture from '../benchmark/pricing-journey.json' with { type: 'json' };
import { inspectPricingJourney } from '../src/pricing-journey.js';
import { renderReport } from '../src/render-report.js';

test('follows relative pricing link and checks independently supplied answer', () => {
  const report = inspectPricingJourney(capture);
  assert.deepEqual(report.pricingJourney, { version: 1, documentsRead: 2, navigationSteps: 1,
    candidates: 1, navigation: 'destination-read', retrieval: { text: 'success', structured: 'mismatch', agreement: 'disagree' } });
  assert.match(renderReport(report), /Returned a different price or currency/);
});

test('distinguishes navigation failure from incomplete capture', () => {
  for (const [html, outcome] of [['<p>Pricing</p>', 'missing-link'], ['<a href="/x">Pricing</a>', 'destination-outside-capture'],
    ['<a href="/x">Pricing</a><a href="/y">Pricing</a>', 'ambiguous-links']]) {
    const { pricingJourney } = inspectPricingJourney({ ...capture, pages: { '/shop/': html } });
    assert.equal(pricingJourney.navigation, outcome);
    assert.equal(pricingJourney.retrieval, undefined);
  }
});
