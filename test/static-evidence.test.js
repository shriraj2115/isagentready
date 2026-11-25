import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectHtml, MAX_DOCUMENT_BYTES } from '../src/static-evidence.js';

test('records deterministic structural observations and omits raw page values', () => {
  const html = '<html lang="en"><head><title>Private sample title</title></head></html>';
  const result = inspectHtml(html);
  assert.deepEqual(result.map(({status}) => status), ['pass', 'pass', 'fail', 'not-applicable']);
  assert.deepEqual(inspectHtml(html), result);
  assert.equal(JSON.stringify(result).includes('Private sample title'), false);
});

test('ignores title markup inside script and template content', () => {
  const html = '<html lang=" "><head><script>"<title>Fake</title>"</script><template><title>Fake</title></template></head>';
  assert.deepEqual(inspectHtml(html).map(({status}) => status), ['fail', 'fail', 'fail', 'not-applicable']);
});

test('requires nonempty title content', () => {
  assert.equal(inspectHtml('<title>&nbsp;</title>')[1].status, 'fail');
});

test('rejects invalid input and caps bytes before parsing', () => {
  assert.throws(() => inspectHtml(null), TypeError);
  assert.throws(() => inspectHtml('é'.repeat(MAX_DOCUMENT_BYTES / 2 + 1)), RangeError);
});

test('detects metadata declarations without retaining their values', () => {
  const findings = inspectHtml(`<head>
    <meta name="DESCRIPTION" content="Confidential summary">
    <link rel="alternate CANONICAL" href="/private-path">
  </head>`);
  assert.deepEqual(findings.slice(2).map(({ status }) => status), ['pass', 'pass']);
  assert.doesNotMatch(JSON.stringify(findings), /Confidential summary|private-path/);
});

test('reports duplicate and empty metadata and ignores template declarations', () => {
  const findings = inspectHtml(`<head>
    <meta name="description" content="one"><meta name="description" content="two">
    <link rel="canonical" href=" "><template><link rel="canonical" href="/other"></template>
  </head>`);
  assert.deepEqual(findings.slice(2).map(({ evidence }) => evidence.observation), [
    'multiple-declarations', 'missing-or-empty',
  ]);
});
