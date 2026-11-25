import assert from 'node:assert/strict';
import test from 'node:test';
import { buildStaticReport } from '../src/static-report.js';

test('builds stable scope and provenance for offline and HTTP documents', () => {
  const html = Buffer.from('<html lang="en"><title>Private title</title>');
  const offline = buildStaticReport(html);
  const source = 'http://127.0.0.1:1234/fixture';
  const fixture = buildStaticReport(html, { source, controlledFixture: true });
  assert.equal(offline.scope, 'offline-static-html');
  assert.equal(offline.source, undefined);
  assert.equal(fixture.scope, 'single-http-document');
  assert.equal(fixture.source, source);
  assert.equal(fixture.controlledFixture, true);
  assert.deepEqual(fixture.findings, offline.findings);
  assert.doesNotMatch(JSON.stringify(fixture), /Private title/);
});

test('rejects invalid UTF-8 before parsing', () => {
  assert.throws(() => buildStaticReport(Buffer.from([0xff])), TypeError);
});

test('includes versioned counts that reconcile with the findings', () => {
  const report = buildStaticReport(Buffer.from('<html lang="en"><title>Example</title>'));
  assert.deepEqual(report.summary, { version: 1, pass: 2, fail: 2, 'not-applicable': 2 });
  assert.equal(report.summary.pass + report.summary.fail + report.summary['not-applicable'],
    report.findings.length);
});
