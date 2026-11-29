import test from 'node:test';
import assert from 'node:assert/strict';
import { repositoryResult } from '../src/repository-review.js';

test('repository inventory limits each check to one vote and escapes path evidence', () => {
  assert.match(repositoryResult('inventory', 'README.md\ntests/<unsafe>.js\ntests/x'), /2 of 6/);
  assert.match(repositoryResult('inventory', 'tests/<unsafe>.js'), /&lt;unsafe&gt;/);
});
test('upstream scores and findings are attributed to the imported report', () => {
  const input = JSON.stringify({ schema_version: '1.0.0', overall_score: 81, certification_level: 'Gold', attributes_total: 1,
    findings: [{ attribute: { name: 'README' }, status: 'fail', evidence: ['<missing>'], remediation: { summary: 'Document setup' } }] });
  const html = repositoryResult('ambient', input);
  assert.match(html, /81\/100/);
  assert.match(html, /Document setup/);
  assert.match(html, /&lt;missing&gt;/);
  assert.throws(() => repositoryResult('ambient', '{}'));
});
