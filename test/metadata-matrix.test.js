import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectHtml } from '../src/static-evidence.js';

const languages = [['', 'fail'], [' lang=" "', 'fail'], [' lang="en"', 'pass']];
const titles = [['', 'fail'], ['<title> </title>', 'fail'], ['<title>Example</title>', 'pass']];
const descriptions = [
  ['', 'fail'],
  ['<meta name="description" content=" ">', 'fail'],
  ['<meta name="description" content="summary">', 'pass'],
  ['<meta name="description" content="first"><meta name="description" content="second">', 'fail'],
];
const canonicals = [
  ['', 'not-applicable'],
  ['<link rel="canonical" href="">', 'fail'],
  ['<link rel="canonical" href="/article">', 'pass'],
  ['<link rel="canonical" href="/one"><link rel="canonical" href="/two">', 'fail'],
];

test('covers every metadata state combination in all six head orders', () => {
  let cases = 0;
  for (const [language, languageStatus] of languages) {
    for (const [title, titleStatus] of titles) {
      for (const [description, descriptionStatus] of descriptions) {
        for (const [canonical, canonicalStatus] of canonicals) {
          const expected = {
            'document-language': languageStatus,
            'document-title': titleStatus,
            'meta-description': descriptionStatus,
            'canonical-declaration': canonicalStatus,
            'json-ld-syntax': 'not-applicable',
            'main-landmark': 'fail',
          };
          const orders = [
            [title, description, canonical], [title, canonical, description],
            [description, title, canonical], [description, canonical, title],
            [canonical, title, description], [canonical, description, title],
          ];
          for (const elements of orders) {
            const html = `<!doctype html><html${language}><head>${elements.join('')}</head></html>`;
            const findings = inspectHtml(html);
            assert.equal(findings.length, Object.keys(expected).length, html);
            assert.deepEqual(Object.fromEntries(findings.map(({ id, status }) => [id, status])), expected, html);
            cases++;
          }
        }
      }
    }
  }
  assert.equal(cases, 864);
});
