import orderDemo from '../benchmark/order-dialog-result.json' with { type: 'json' };
import { comparisonHtml } from './comparison-html.js';
import { readBoundedFile } from './report-file.js';
import { compareReports } from './report-comparison.js';
import { renderReport } from './render-report.js';
import { reportRepairHandoff } from './report-worklist.js';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';
import { buildStaticReport } from './static-report.js';

const beforeFixture = new URL('../test/fixtures/regression-negative.html', import.meta.url);
const afterFixture = new URL('../test/fixtures/regression-baseline.html', import.meta.url);
const baselineId = 'sample-before';

async function loadSample(fixture) {
  return buildStaticReport(await readBoundedFile(fixture, MAX_DOCUMENT_BYTES));
}

export async function sampleReportResponse(path) {
  switch (path) {
    case '/sample': {
      const before = await loadSample(beforeFixture);
      return {
        type: 'text/html',
        content: renderReport(before, {
          reportId: baselineId,
          orderDemo,
          repairHandoffUrl: '/sample/repair.json',
          sampleComparisonUrl: '/sample/comparison',
        }),
      };
    }
    case '/sample/repair.json': {
      const before = await loadSample(beforeFixture);
      return {
        type: 'application/json',
        content: JSON.stringify(reportRepairHandoff(before, baselineId), null, 2) + '\n',
      };
    }
    case '/sample/comparison': {
      const [before, after] = await Promise.all([loadSample(beforeFixture), loadSample(afterFixture)]);
      return {
        type: 'text/html',
        content: comparisonHtml(compareReports(before, after), {
          before, after, reportIds: [baselineId, 'sample-after'], projectName: 'Sample repair results',
        }),
      };
    }
    default:
      return undefined;
  }
}
