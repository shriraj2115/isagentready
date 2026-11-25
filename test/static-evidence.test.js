import assert from 'node:assert/strict';
import test from 'node:test';
import { inspectHtml, MAX_DOCUMENT_BYTES } from '../src/static-evidence.js';

test('records deterministic structural observations and omits raw page values', () => {
  const html = '<html lang="en"><head><title>Private sample title</title></head></html>';
  const result = inspectHtml(html);
  assert.deepEqual(result.map(({status}) => status), ['pass', 'pass']);
  assert.deepEqual(inspectHtml(html), result);
  assert.equal(JSON.stringify(result).includes('Private sample title'), false);
});

test('ignores title markup inside script and template content', () => {
  const html = '<html lang=" "><head><script>"<title>Fake</title>"</script><template><title>Fake</title></template></head>';
  assert.deepEqual(inspectHtml(html).map(({status}) => status), ['fail', 'fail']);
});

test('requires nonempty title content', () => {
  assert.equal(inspectHtml('<title>&nbsp;</title>')[1].status, 'fail');
});

test('rejects invalid input and caps bytes before parsing', () => {
  assert.throws(() => inspectHtml(null), TypeError);
  assert.throws(() => inspectHtml('é'.repeat(MAX_DOCUMENT_BYTES / 2 + 1)), RangeError);
});
