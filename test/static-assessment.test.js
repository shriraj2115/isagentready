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

test('applies the score and coverage formula across all supported status combinations', () => {
  const { findings } = buildStaticReport(Buffer.from(''));
  const statuses = ['pass', 'fail', 'not-applicable'];
  for (let index = 0; index < statuses.length ** findings.length; index++) {
    let combination = index;
    const entries = findings.map((finding) => {
      const status = statuses[combination % statuses.length];
      combination = Math.floor(combination / statuses.length);
      return { ...finding, status };
    });
    const excluded = entries.filter(({ id, status }) =>
      (id === 'canonical-declaration' || id === 'json-ld-syntax') && status === 'not-applicable').length;
    const applicable = entries.length - excluded;
    const evaluated = entries.filter(({ status }) => status !== 'not-applicable').length;
    const passed = entries.filter(({ status }) => status === 'pass').length;
    const assessment = assessStaticFindings(entries);
    assert.equal(assessment.coveragePercent, Math.round(evaluated * 100 / applicable));
    assert.equal(assessment.score, evaluated === applicable ? Math.round(passed * 100 / applicable) : null);
  }
});

test('conflicting rule versions are unevaluated regardless of finding order', () => {
  const { findings } = buildStaticReport(Buffer.from('<html lang="en"><title>Example</title>'));
  for (const id of ['document-title', 'canonical-declaration']) {
    const original = findings.find((finding) => finding.id === id);
    for (const version of [1, 2]) {
      const conflict = { ...original, version, status: 'fail' };
      const entries = [...findings, conflict];
      const assessment = assessStaticFindings(entries);
      assert.equal(assessment.score, null);
      assert.ok(assessment.coveragePercent < 100);
      assert.deepEqual(assessStaticFindings(entries.reverse()), assessment);
    }
  }
});

test('reports distinct evidence blockers in methodology order', () => {
  const { findings } = buildStaticReport(Buffer.from(''));
  const evidence = findings
    .filter(({ id }) => id !== 'document-language')
    .map((finding) => {
      if (finding.id === 'document-title') return { ...finding, version: 2 };
      if (finding.id === 'meta-description') return { ...finding, status: 'not-applicable' };
      return finding;
    });
  const assessment = assessStaticFindings(evidence.reverse());
  assert.deepEqual(assessment.blockers, [
    { id: 'document-language', reason: 'missing-evidence' },
    { id: 'document-title', reason: 'unsupported-version' },
    { id: 'meta-description', reason: 'unevaluated-status' },
  ]);
  assert.equal(assessment.score, null);
});
