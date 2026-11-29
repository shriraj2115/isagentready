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

test('GitHub review uses immutable tree IDs and rejects partial inventories and arbitrary hosts', async () => {
  const { githubInventory } = await import('../src/github-tree.js');
  const sha = 'a'.repeat(40);
  const urls = [];
  let truncated = false;
  const request = async url => {
    urls.push(url);
    return Response.json(url.includes('/commits?') ? [{ sha, commit: { tree: { sha } } }] :
      { truncated, tree: [{ type: 'blob', mode: '100644', path: 'README.md' }] });
  };
  assert.deepEqual(await githubInventory('https://github.com/demo/sample', request), { inventory: 'README.md', revision: sha });
  assert.match(urls[1], new RegExp('/git/trees/' + sha));
  truncated = true;
  await assert.rejects(githubInventory('https://github.com/demo/sample', request), /Incomplete/);
  await assert.rejects(githubInventory('https://other.example/demo/sample', request), /github.com/);
});
