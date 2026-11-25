import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStaticReport } from '../src/static-report.js';
import { assessStaticFindings } from '../src/static-assessment.js';

test('scores only applicable checks under the static foundation methodology', () => {
  const { findings, assessment } = buildStaticReport(Buffer.from('<html lang="en"><title>Example</title>'));
  assert.deepEqual(assessment, {
    methodology: 'static-foundation-v1', applicable: 4, evaluated: 4, excluded: 2,
    coveragePercent: 100, score: 50,
  });
  assert.deepEqual(assessStaticFindings([...findings].reverse()), assessment);
  const invalid = [
    findings.slice(1),
    [...findings, findings[0]],
    [{ ...findings[0], version: 2 }, ...findings.slice(1)],
    [{ ...findings[0], status: 'not-applicable' }, ...findings.slice(1)],
  ];
  for (const entries of invalid) assert.equal(assessStaticFindings(entries).score, null);
  assert.deepEqual(assessStaticFindings([...findings, { id: 'unknown', status: 'pass' }]), assessment);
});
