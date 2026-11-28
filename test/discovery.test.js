import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStaticReport } from '../src/static-report.js';
import { renderReport } from '../src/render-report.js';

test('records optional alternate links without retaining destinations or changing scoring', () => {
  const head = '<link rel="Alternate stylesheet" href="/private-slug" type="TEXT/MARKDOWN; charset=utf-8" hreflang="de">' +
    '<link rel="alternate" href="/feed" type="application/atom+xml"><link rel="alternate" href="/data" type="application/json">' +
    '<link rel="alternate" href="javascript:void(0)" type="application/json"><link rel="alternate" href="#data" type="application/json">';
  const report = buildStaticReport(Buffer.from('<head>' + head + '</head><body><link rel="alternate" href="/late" type="text/markdown">'));
  assert.deepEqual(report.discovery, { version: 1, feeds: 1, json: 1, markdown: 1, languages: 1 });
  assert.deepEqual(report.assessment, buildStaticReport(Buffer.from('')).assessment);
  assert.doesNotMatch(JSON.stringify(report), /private-slug/);
  assert.match(renderReport(report), /Markdown alternatives<\/strong> · 1 declared/);
  delete report.discovery;
  assert.doesNotMatch(renderReport(report), /Copy discovery evidence/);
});
