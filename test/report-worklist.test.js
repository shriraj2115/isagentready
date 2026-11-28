import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { reportWorklist, reportWorklistCsv } from '../src/report-worklist.js';

test('orders the remediation worklist by what applies to the page', async () => {
  const report = JSON.parse(await readFile(new URL('./fixtures/regression-negative.json', import.meta.url)));
  report.findings.push({ ...report.findings[0], version: 2 });
  const worklist = reportWorklist(report);

  assert.match(worklist, /Confirmed findings: 7/);
  const headings = [
    'Page essentials',
    'Features used on this page',
    'Checks outside the current rule set',
  ];
  const [essential, conditional, outside] = headings.map((heading) => worklist.indexOf(heading));
  assert.ok(essential >= 0 && essential < conditional && conditional < outside);
  const basics = worklist.slice(essential, conditional);
  assert.match(basics, /main-landmark \(rule version 1\)/);
  assert.doesNotMatch(basics, /canonical-declaration|json-ld-syntax/);
  const features = worklist.slice(conditional, outside);
  assert.match(features, /canonical-declaration \(rule version 1\)/);
  assert.match(features, /json-ld-syntax \(rule version 1\)/);
  assert.match(worklist.slice(outside), /document-language \(rule version 2\)/);
});

test('CSV encodes cell content safely and retains a header for clean reports', async () => {
  const report = JSON.parse(await readFile(new URL('./fixtures/regression-negative.json', import.meta.url)));
  const finding = report.findings[0];
  finding.evidence.observation = ' =1+1';
  finding.remediation = 'Quote "this", then rescan.\nKeep the page open.';
  const csv = reportWorklistCsv(report, 'local-report');
  assert.match(csv, /^"Report ID","Scanned document","Scope"/);
  assert.match(csv, /"' =1\+1"/);
  assert.match(csv, /"Quote ""this"", then rescan\.\nKeep the page open\."/);
  assert.match(csv, /"local-report","Local HTML document","Single-document static HTML","Page essentials"/);
  report.findings = [];
  assert.equal(reportWorklistCsv(report, 'local-report').split('\r\n').length, 2);
});
