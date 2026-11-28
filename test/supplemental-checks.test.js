import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildStaticReport } from '../src/static-report.js';

function verifyRule(id, positive, negative) {
  for (const [fixture, expected] of [['baseline', positive], ['negative', negative]]) {
    const html = readFileSync(new URL('./fixtures/regression-' + fixture + '.html', import.meta.url));
    const check = buildStaticReport(html).supplementalChecks.find(row => row.id === id);
    assert.equal(check.version, 1);
    assert.equal(check.observation, expected);
  }
}

test('viewport-meta fixture observations', () => {
  verifyRule('viewport-meta', 'declared', 'missing or empty');
});

test('open-graph-basics fixture observations', () => {
  verifyRule('open-graph-basics', 'all four declared', 'missing or empty: og:title, og:type, og:image, og:url');
});

test('robots-noindex fixture observations', () => {
  verifyRule('robots-noindex', 'no explicit noindex detected', 'indexing restriction declared');
});

test('image-alt-coverage fixture observations', () => {
  verifyRule('image-alt-coverage', '1 of 1 have alt', '0 of 1 have alt');
});
