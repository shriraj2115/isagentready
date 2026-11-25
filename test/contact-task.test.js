import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { locateContactLink, verifyContactTask } from '../src/contact-task.js';

test('verifies a known destination without following links', () => {
  const expected = '/support/contact';
  const contact = '<a href="/support/contact"><span>Contact</span> us</a>';
  assert.equal(verifyContactTask(contact, expected), 'success');
  assert.equal(verifyContactTask(contact, '/wrong'), 'mismatch');
  assert.equal(verifyContactTask(contact + '<a href="/other">Contact</a>', expected), 'ambiguous');
  assert.equal(verifyContactTask(contact + contact, expected), 'success');
  assert.equal(verifyContactTask('<a href="/help">Help</a>', expected), 'missing');
});

test('ignores hidden, inert, malformed and out-of-scope links', () => {
  const html = `<section hidden><a href="/secret">Contact us</a></section>
    <a aria-hidden="true" href="/secret">Contact</a>
    <template><a href="/secret">Contact</a></template>
    <a href="/wrong">Contact<style> ignored</style> information</a>
    <a href="https://other.invalid/contact">Contact</a>
    <a href="http://[">Contact</a><a>Contact</a>
    <a href="https://user@fixture.invalid/contact">Contact</a>`;
  assert.deepEqual(locateContactLink(html), []);
  assert.throws(() => locateContactLink(null), RangeError);
});

test('runs the controlled benchmark from a file and reports an outcome', () => {
  for (const [expected, status, outcome] of [
    ['/support/contact', 0, 'success'], ['/missing', 2, 'mismatch'],
  ]) {
    const result = spawnSync(process.execPath, ['src/run-contact-task.js',
      'test/fixtures/contact-task.html', expected], { encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { task: 'locate-contact-link', version: 1, outcome });
  }
  assert.equal(spawnSync(process.execPath, ['src/run-contact-task.js']).status, 1);
});

test('the controlled suite runs all labeled cases and reports deterministic results', () => {
  const output = spawnSync(process.execPath, ['src/run-contact-suite.js'], { encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr);
  const suite = JSON.parse(output.stdout);
  assert.equal(suite.total, 10);
  assert.equal(new Set(suite.results.map(({ id }) => id)).size, suite.total);
  assert.equal(suite.mismatches, 0);
  assert.deepEqual(new Set(suite.results.map(({ actual }) => actual)),
    new Set(['success', 'mismatch', 'ambiguous', 'missing']));
});

test('the privacy suite independently verifies its controlled outcomes', () => {
  const output = spawnSync(process.execPath, ['src/run-privacy-suite.js'], { encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr);
  const suite = JSON.parse(output.stdout);
  assert.equal(suite.suite, 'controlled-privacy-discovery');
  assert.equal(suite.total, 6);
  assert.equal(suite.mismatches, 0);
  assert.deepEqual(suite.results.map(({ actual }) => actual),
    ['success', 'success', 'missing', 'missing', 'mismatch', 'ambiguous']);
});

test('paired discovery verifies repaired, regressed and unchanged outcomes', () => {
  const run = () => spawnSync(process.execPath, ['src/run-discovery-pairs.js'], { encoding: 'utf8' });
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(run().stdout, first.stdout);
  const suite = JSON.parse(first.stdout);
  assert.equal(suite.total, 6);
  assert.equal(suite.mismatches, 0);
  assert.deepEqual(suite.results.map(({ transition }) => transition),
    ['improvement', 'improvement', 'improvement', 'regression', 'unchanged', 'changed-failure']);
});
