import { githubInventory } from './github-tree.js';
import { repositoryForm, repositoryResult } from './repository-review.js';
import { copyScriptPolicy } from './report-copy.js';
import { sampleReportResponse } from './sample-report.js';
import { verifyRepairHandoff } from './repair-verification.js';
import { reportRepairHandoff, reportWorklist, reportWorklistCsv } from './report-worklist.js';
import { renderLockedReportPreview, reportPreview } from './report-preview.js';
import { loadJobFixture } from './fixture-job-worker.js';
import { addReportIntegrity, verifyReportIntegrity } from './report-integrity.js';
import { comparisonHtml } from './comparison-html.js';
import { compareReports } from './report-comparison.js';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { scanFixture } from './controlled-fixture.js';
import { filesystemReportStore, reportFile } from './filesystem-report-store.js';
import { escapeHtml, reportPage } from './report-html.js';
import { renderReport } from './render-report.js';

function renderIndex(recent, jobs) {
  const items = recent.map(({ id, saved }) => {
    const timestamp = new Date(saved).toISOString();
    return `<li><a href="/reports/${id}">Report ${id.slice(0, 8)}</a> <time datetime="${timestamp}">${timestamp}</time></li>`;
  });
  const history = items.length ? `<ul class="history">${items.join('')}</ul>` : '<p>No saved reports yet.</p>';
  const options = recent.map(({ id, saved }) =>
    `<option value="${id}">${new Date(saved).toISOString()} · ${id.slice(0, 8)}</option>`).join('');
  const compareForm = recent.length >= 2 ? `<form method="get" action="/compare">
<label>Before <select name="before" required><option value="">Select report</option>${options}</select></label>
<label>After <select name="after" required><option value="">Select report</option>${options}</select></label>
<button>Compare reports</button></form>` : '';
  const jobItems = jobs?.map(({ id, state, created_at }) => {
    const timestamp = created_at.toISOString();
    return `<li><a href="/scans/${id}">Scan ${id.slice(0, 8)}</a> · ${state} ·
<time datetime="${timestamp}">${timestamp}</time></li>`;
  });
  const jobHistory = jobItems ? `<section class="panel" aria-labelledby="jobs"><h2 id="jobs">Recent scans</h2>
${jobItems.length ? `<ul class="history">${jobItems.join('')}</ul>` : '<p>No scans yet.</p>'}</section>` : '';
  return reportPage('IsAgentReady local scanner', `<nav class="workspace-nav" aria-label="Workspace"><strong><i aria-hidden="true"></i>IsAgentReady</strong><a href="#history">Report history</a></nav>
<header class="report-header scanner-hero"><p class="report-brand">Local scanner</p><h1>Agent readiness<br>workspace</h1>
<p>Scan the configured HTML fixture to see what an agent can read and what your team can repair.</p>
<form method="post" action="/reports"><button>Scan fixture</button>
<a class="hero-link" href="/sample">Explore a sample report</a></form>
<div class="radar" aria-hidden="true"><span></span></div>
</header><div class="layout">
${jobHistory}<section class="panel" aria-labelledby="history"><h2 id="history">Recent reports</h2>${history}${compareForm}</section>
<section class="panel"><h2>Repository readiness</h2><p>Review the signals available to a coding agent working in a Git repository.</p><a href="/repository">Assess a repository</a></section>
<section class="panel repair-card"><h2>Repair verification</h2><p>Inspect a sample repair, compare both scans, and see which fixes passed verification.</p><a href="/sample/comparison">Explore the comparison <span aria-hidden="true">↗</span></a></section></div>`,
  { formAction: "'self'" });
}

const jobMessages = {
  queued: 'Your scan is queued.',
  running: 'Your scan is running.',
  completed: 'Your report is ready.',
  failed: 'The scan could not complete.',
  cancelled: 'The scan was cancelled.',
};
const failureMessages = {
  'fixture-changed': 'The fixture changed after submission. Start a new scan.',
  'fixture-scan-failed': 'Check that the fixture is readable, valid UTF-8 and within the size limit. If using Docker capture, check that the scanner image and Docker daemon are available.',
  'retry-limit': 'The scan did not finish after three claims. Start a new scan.',
};

function renderScanPreview(preview) {
  if (!preview) return '<p>The report summary is unavailable.</p>';
  const { assessment, summary, examples, additionalIssueCount } = preview;
  const score = assessment
    ? `<p>Provisional static score: ${assessment.score ?? 'Withheld'} · Coverage: ${assessment.coveragePercent}%</p>`
    : '';
  const fixes = examples.length ? `<h3>Suggested fixes</h3><ul>
${examples.map(({ id, remediation }) => `<li><strong>${escapeHtml(id)}</strong> ${escapeHtml(remediation)}</li>`).join('\n')}
</ul>` : '';
  const remaining = additionalIssueCount > 0
    ? `<p>See ${additionalIssueCount} more in the full report.</p>` : '';
  return `<section class="panel" aria-labelledby="scan-summary"><h2 id="scan-summary">Static HTML summary</h2>
${score}<p>Passed: ${summary.pass} · Failed: ${summary.fail} · Not applicable: ${summary['not-applicable']}</p>
${fixes}${remaining}</section>`;
}

function renderJob(job, preview, previousReportId) {
  let next = '<p><a href="/scans/' + job.id + '">Refresh status</a></p>';
  if (job.state === 'completed') {
    next = renderScanPreview(preview) + '<p><a href="/reports/' + job.id + '">Open report</a></p>';
    if (preview && previousReportId) {
      const query = new URLSearchParams({ before: previousReportId, after: job.id });
      next += `<p><a href="/compare?${escapeHtml(query)}">Compare with previous report</a></p>`;
    }
  }
  if (job.state === 'queued' || job.state === 'running') {
    next += `<form method="post" action="/scans/${job.id}/cancel"><button>Cancel scan</button></form>`;
  }
  if (job.state === 'cancelled') next = '';
  if (job.state === 'failed') next = `<p>${failureMessages[job.error_code] ?? 'Start a new scan.'}</p>`;
  return reportPage('IsAgentReady scan status', `<header class="report-header"><p class="report-brand">IsAgentReady</p><h1>Scan status</h1>
<p>${jobMessages[job.state]}</p></header>${next}<p><a href="/">Back to scanner</a></p>`,
  { formAction: "'self'" });
}

function scanResponse(job) {
  return {
    id: job.id, state: job.state,
    ...(job.state === 'completed' && { reportUrl: '/v1/reports/' + job.id }),
    ...(job.error_code && { error: job.error_code }),
  };
}

function repairVerificationResult(before, after, beforeId, afterId) {
  const handoff = reportRepairHandoff(before, beforeId);
  return { ...verifyRepairHandoff(handoff, before, after), rescanReportId: afterId };
}

async function loadReport(store, id, requireEntitlement = false, workspace = '') {
  const bytes = requireEntitlement ? await store.readEntitled(id, workspace) : await store.read(id, workspace);
  const report = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  verifyReportIntegrity(report);
  return report;
}

const tokenPattern = /^[A-Za-z0-9_-]{32,128}$/;
const hash = (value) => createHash('sha256').update(value).digest();

function workspaceCredentials(config, operator) {
  if (config === undefined) return null;
  const invalid = () => new Error('Workspace tokens must be a JSON object with unique credentials and valid workspace IDs');
  let configured;
  try {
    configured = JSON.parse(config);
  } catch {
    throw invalid();
  }
  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) throw invalid();
  const entries = Object.entries(configured);
  if (!entries.length) throw invalid();
  const credentials = new Map();
  const operatorDigest = operator?.toString('hex');
  for (const [workspace, token] of entries) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(workspace) || typeof token !== 'string' || !tokenPattern.test(token)) {
      throw invalid();
    }
    const digest = hash('Bearer ' + token).toString('hex');
    if (digest === operatorDigest || credentials.has(digest)) throw invalid();
    credentials.set(digest, workspace);
  }
  return credentials;
}

export function createLocalReportServer({ fixture, directory, store = filesystemReportStore(directory),
  apiToken, brokerSnapshot, requireReportEntitlement = false, workspaceTokens }) {
  if (apiToken !== undefined && (typeof apiToken !== 'string' || !tokenPattern.test(apiToken))) {
    throw new Error('REST token must have 32 to 128 URL-safe characters');
  }
  if (requireReportEntitlement && typeof store.readEntitled !== 'function') {
    throw new Error('Report entitlements require the PostgreSQL store');
  }
  const expected = apiToken === undefined ? null : hash('Bearer ' + apiToken);
  const workspaces = workspaceCredentials(workspaceTokens, expected);
  if (workspaces && (typeof store.jobs?.takeWorkspaceSubmission !== 'function' || typeof store.readEntitled !== 'function')) {
    throw new Error('Workspace tokens require the PostgreSQL store');
  }
  let submissionsInFlight = 0;
  let readingQueue = false;
  async function submitFixture(key, workspace = '') {
    // Bound requests waiting for fixture I/O or an admission connection.
    if (submissionsInFlight >= 8) return {};
    submissionsInFlight++;
    try {
      if (workspace && !await store.jobs.takeWorkspaceSubmission(workspace)) return { rateLimited: true };
      const { fingerprint } = await loadJobFixture(fixture);
      return { fingerprint, job: await store.jobs.submit(key, fingerprint, workspace) };
    } finally {
      submissionsInFlight--;
    }
  }
  let scanning = false;
  return createServer(async (request, response) => {
    const host = `127.0.0.1:${request.socket.localPort}`;
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-content-type-options', 'nosniff');
    response.setHeader('referrer-policy', 'no-referrer');
    response.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; " + copyScriptPolicy);
    const send = (status, content, type = 'text/plain') => {
      response.writeHead(status, { 'content-type': type + '; charset=utf-8' }).end(content);
    };
    const json = (status, value) => send(status, JSON.stringify(value), 'application/json');
    if (request.headers.host !== host) return send(421, 'Use the local scanner address.');

    const api = request.url.startsWith('/v1/');
    if (workspaces && !api) return send(404, 'Use the workspace REST API.');
    const operations = request.url === '/v1/ops/queue';
    let workspace = '';
    if (api && (expected || workspaces)) {
      const digest = hash(request.headers.authorization ?? '');
      if (workspaces && !operations) workspace = workspaces.get(digest.toString('hex'));
      if (workspace === undefined || (workspace === '' && expected && !timingSafeEqual(expected, digest))) {
        response.setHeader('www-authenticate', 'Bearer');
        return json(401, { error: 'unauthorized' });
      }
    }

    if (request.url === '/v1/usage') {
      if (!workspace) return json(404, { error: 'not-found' });
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return json(405, { error: 'method-not-allowed' });
      }
      try {
        return json(200, await store.jobs.monthlyUsage(workspace));
      } catch {
        return json(503, { error: 'usage-unavailable' });
      }
    }

    if (operations) {
      if (!expected || !store.jobs) return json(404, { error: 'not-found' });
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return json(405, { error: 'method-not-allowed' });
      }
      if (readingQueue) {
        response.setHeader('retry-after', '1');
        return json(503, { error: 'queue-metrics-busy' });
      }
      readingQueue = true;
      try {
        const queue = await store.jobs.queueSnapshot();
        return json(200, { queue, broker: brokerSnapshot?.() ?? null });
      } catch {
        return json(503, { error: 'queue-metrics-unavailable' });
      } finally {
        readingQueue = false;
      }
    }

    if (workspace && request.method === 'GET' &&
        (request.url === '/v1/scans' || request.url.startsWith('/v1/scans?'))) {
      const query = new URLSearchParams(request.url.slice('/v1/scans'.length));
      const before = query.get('before');
      if (query.size && (query.size !== 1 || !reportFile.test(before + '.json'))) {
        return json(400, { error: 'invalid-scan-cursor' });
      }
      try {
        const scans = await store.jobs.list(workspace, { before, limit: 21 });
        return json(200, {
          scans: scans.slice(0, 20).map((scan) => ({ ...scanResponse(scan), createdAt: scan.created_at })),
          ...(scans.length > 20 && { nextCursor: scans[19].id }),
        });
      } catch {
        return json(503, { error: 'scan-history-unavailable' });
      }
    }

    if (store.jobs && (request.url === '/v1/scans' || request.url.startsWith('/v1/scans/'))) {
      try {
        let job;
        if (request.url === '/v1/scans' && request.method === 'POST') {
          if ((request.headers.origin && request.headers.origin !== `http://${host}`) ||
              request.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: 'origin-denied' });
          const key = request.headers['idempotency-key'];
          if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(key) ||
              Number(request.headers['content-length'] ?? 0) !== 0 || request.headers['transfer-encoding']) {
            return json(400, { error: 'invalid-scan-request' });
          }
          const admitted = await submitFixture(key, workspace);
          if (admitted.rateLimited) {
            response.setHeader('retry-after', '60');
            return json(429, { error: 'workspace-scan-rate-limited' });
          }
          job = admitted.job;
          if (!job) {
            response.setHeader('retry-after', '5');
            return json(503, { error: 'scan-queue-full' });
          }
          if (job.fixture_sha256 !== admitted.fingerprint) return json(409, { error: 'idempotency-conflict' });
          response.setHeader('location', '/v1/scans/' + job.id);
        } else if (request.method === 'DELETE') {
          if ((request.headers.origin && request.headers.origin !== `http://${host}`) ||
              request.headers['sec-fetch-site'] === 'cross-site') return json(403, { error: 'origin-denied' });
          const id = reportFile.exec(request.url.slice('/v1/scans/'.length) + '.json')?.[1];
          if (id) job = await store.jobs.cancel(id, workspace);
          if (job && job.state !== 'cancelled') return json(409, { error: 'scan-already-finished' });
        } else if (request.method === 'GET') {
          const id = reportFile.exec(request.url.slice('/v1/scans/'.length) + '.json')?.[1];
          if (id) job = await store.jobs.status(id, workspace);
        }
        if (!job) return json(404, { error: 'not-found' });
        return json(request.method === 'POST' ? 202 : 200, scanResponse(job));
      } catch (error) {
        if (error.code === 'WORKSPACE_MONTHLY_QUOTA') {
          return json(429, { error: 'workspace-monthly-scan-quota', resetsAt: error.resetsAt });
        }
        if (error.code === 'WORKSPACE_QUEUE_FULL') {
          response.setHeader('retry-after', '5');
          return json(429, { error: 'workspace-queue-full' });
        }
        return json(500, { error: 'scan-unavailable' });
      }
    }

    if (api) {
      const queryStart = request.url.indexOf('?');
      const pathname = queryStart === -1 ? request.url : request.url.slice(0, queryStart);
      const reportPath = pathname.startsWith('/v1/reports/') ? pathname.slice('/v1/reports/'.length) : '';
      const [document, view, extra] = reportPath.split('/');
      const id = reportFile.exec(document + '.json')?.[1];
      const verification = view === 'verification';
      if (!id || extra !== undefined || ![undefined, 'preview', 'repair', 'verification'].includes(view) ||
          (queryStart !== -1 && !verification)) return json(404, { error: 'not-found' });
      if (request.method !== 'GET') {
        response.setHeader('allow', 'GET');
        return json(405, { error: 'method-not-allowed' });
      }

      let rescanId;
      if (verification) {
        const query = new URLSearchParams(queryStart === -1 ? '' : request.url.slice(queryStart + 1));
        rescanId = reportFile.exec(query.get('rescan') + '.json')?.[1];
        if (query.size !== 1 || !rescanId || rescanId === id) {
          return json(400, { error: 'invalid-rescan' });
        }
      }
      let requestedReport = id;
      try {
        const entitledRead = view !== 'preview' && (requireReportEntitlement || Boolean(workspaces));
        const report = await loadReport(store, id, entitledRead, workspace);
        if (view === 'preview') return json(200, reportPreview(report));
        if (view === 'repair') return json(200, reportRepairHandoff(report, id));
        if (verification) {
          requestedReport = rescanId;
          const rescan = await loadReport(store, rescanId, entitledRead, workspace);
          return json(200, repairVerificationResult(report, rescan, id, rescanId));
        }
        return json(200, report);
      } catch (error) {
        if (error.code === 'ENOENT') return json(404, { error: 'not-found' });
        if (error.code === 'REPORT_LOCKED') {
          return json(403, { error: 'report-locked', previewUrl: '/v1/reports/' + requestedReport + '/preview' });
        }
        return json(500, { error: 'report-unavailable' });
      }
    }

    try {
      if (request.url === '/repository' && request.method === 'GET') return send(200, repositoryForm(), 'text/html');
      if (request.url === '/repository' && request.method === 'POST') {
        if (request.headers.origin !== `http://${host}`) return send(403, 'Request origin denied.');
        if (request.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') return send(415, 'Expected form data.');
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 1024 * 1024) return send(413, 'Repository input exceeds 1 MiB.');
          chunks.push(chunk);
        }
        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
        try {
          if (form.get('mode') === 'github') {
            const { inventory, revision } = await githubInventory(form.get('input'));
            return send(200, repositoryResult('inventory', inventory, revision), 'text/html');
          }
          return send(200, repositoryResult(form.get('mode'), form.get('input')), 'text/html');
        } catch {
          return send(400, 'Repository review unavailable. Check the input, GitHub availability, or use a local inventory.');
        }
      }
      if (request.method === 'GET' && request.url.startsWith('/sample')) {
        const sample = await sampleReportResponse(request.url);
        if (sample) return send(200, sample.content, sample.type);
      }
      if (request.method === 'GET' && request.url === '/') {
        const [reports, jobs] = await Promise.all([store.list(), store.jobs?.list()]);
        return send(200, renderIndex(reports, jobs), 'text/html');
      }
      if (store.jobs && request.method === 'POST' && request.url.startsWith('/scans/') &&
          request.url.endsWith('/cancel')) {
        if (request.headers.origin !== `http://${host}` ||
            request.headers['sec-fetch-site'] === 'cross-site') return send(403, 'Request origin denied.');
        const id = reportFile.exec(request.url.slice('/scans/'.length, -'/cancel'.length) + '.json')?.[1];
        const job = id ? await store.jobs.cancel(id) : undefined;
        if (!job) return send(404, 'Scan not found.');
        return response.writeHead(303, { location: '/scans/' + job.id }).end();
      }
      if (store.jobs && request.method === 'GET' && request.url.startsWith('/scans/')) {
        const id = reportFile.exec(request.url.slice('/scans/'.length) + '.json')?.[1];
        const job = id ? await store.jobs.status(id) : undefined;
        if (!job) return send(404, 'Scan not found.');
        if (job.state !== 'completed') return send(200, renderJob(job), 'text/html');
        const [preview, previousReportId] = await Promise.all([
          loadReport(store, id).then(reportPreview).catch(() => undefined),
          store.previousReportId?.(id).catch(() => undefined),
        ]);
        return send(200, renderJob(job, preview, previousReportId), 'text/html');
      }
      if (request.method === 'POST' && request.url === '/reports') {
        if (request.headers.origin !== `http://${host}`) return send(403, 'Request origin denied.');
        if (store.jobs) {
          const { job } = await submitFixture(randomUUID());
          if (!job) {
            response.setHeader('retry-after', '5');
            return send(503, 'The scan queue is full. Try again shortly.');
          }
          return response.writeHead(303, { location: '/scans/' + job.id }).end();
        }
        if (scanning) return send(429, 'A fixture scan is already in progress.');
        scanning = true;
        try {
          const report = addReportIntegrity(await scanFixture(fixture));
          const id = randomUUID();
          await store.save(id, JSON.stringify(report, null, 2) + '\n');
          return response.writeHead(303, { location: '/reports/' + id }).end();
        } finally {
          scanning = false;
        }
      }
      const downloadComparison = request.url.startsWith('/compare/download?');
      const downloadVerification = request.url.startsWith('/compare/verification.json?');
      if (request.method === 'GET' &&
          (downloadComparison || downloadVerification || request.url.startsWith('/compare?'))) {
        const query = new URLSearchParams(request.url.slice(request.url.indexOf('?') + 1));
        const ids = ['before', 'after'].map((key) => query.get(key));
        if (query.size !== 2 || ids.some((id) => !reportFile.test(id + '.json'))) {
          return send(400, 'Select two saved reports.');
        }
        const [before, after] = await Promise.all(ids.map((id) => loadReport(store, id, requireReportEntitlement)));
        if (downloadVerification) {
          const result = repairVerificationResult(before, after, ...ids);
          const content = JSON.stringify(result, null, 2) + '\n';
          response.setHeader('content-disposition', `attachment; filename="isagentready-${ids[1]}-verification.json"`);
          return send(200, content, 'application/json');
        }
        const comparison = compareReports(before, after);
        const content = comparisonHtml(comparison, {
          before, after, reportIds: ids,
          downloadUrl: downloadComparison ? undefined : '/compare/download?' + query,
          verificationUrl: downloadComparison ? undefined : '/compare/verification.json?' + query,
        });
        if (downloadComparison) {
          response.setHeader('content-disposition', `attachment; filename="isagentready-comparison-${ids[1]}.html"`);
        }
        return send(200, content, 'text/html');
      }
      const path = request.url.startsWith('/reports/') ? request.url.slice('/reports/'.length) : '';
      const repairHandoff = path.endsWith('/repair.json');
      const download = !repairHandoff && path.endsWith('.json');
      const worklist = path.endsWith('/worklist.txt');
      const csv = path.endsWith('/worklist.csv');
      const htmlDownload = path.endsWith('.html');
      const suffix = repairHandoff ? '/repair.json' : download ? '.json' : worklist ? '/worklist.txt' : csv ? '/worklist.csv' : htmlDownload ? '.html' : '';
      const reportId = suffix ? path.slice(0, -suffix.length) : path;
      const id = reportFile.exec(reportId + '.json')?.[1];
      if (request.method !== 'GET' || !id) return send(404, 'Report not found.');
      let report;
      try {
        report = await loadReport(store, id, requireReportEntitlement);
      } catch (error) {
        if (error.code !== 'REPORT_LOCKED' || suffix) throw error;
        const preview = reportPreview(await loadReport(store, id));
        return send(200, renderLockedReportPreview(preview), 'text/html');
      }
      if (repairHandoff) {
        const content = JSON.stringify(reportRepairHandoff(report, id), null, 2) + '\n';
        response.setHeader('content-disposition', `attachment; filename="isagentready-${id}-repair.json"`);
        return send(200, content, 'application/json');
      }
      if (download) {
        response.setHeader('content-disposition', `attachment; filename="isagentready-${id}.json"`);
        return send(200, JSON.stringify(report, null, 2) + '\n', 'application/json');
      }
      if (worklist) {
        const text = reportWorklist(report);
        response.setHeader('content-disposition', `attachment; filename="isagentready-${id}-worklist.txt"`);
        return send(200, text);
      }
      if (csv) {
        const content = reportWorklistCsv(report, id);
        response.setHeader('content-disposition', `attachment; filename="isagentready-${id}-worklist.csv"`);
        return send(200, content, 'text/csv');
      }
      const content = renderReport(report, htmlDownload ? { reportId: id } : {
        reportId: id,
        downloadUrl: `/reports/${id}.json`,
        worklistUrl: `/reports/${id}/worklist.txt`,
        worklistCsvUrl: `/reports/${id}/worklist.csv`,
        repairHandoffUrl: `/reports/${id}/repair.json`,
        htmlDownloadUrl: `/reports/${id}.html`,
      });
      if (htmlDownload) {
        response.setHeader('content-disposition', `attachment; filename="isagentready-report-${id}.html"`);
      }
      return send(200, content, 'text/html');
    } catch (error) {
      if (error.code === 'REPORT_LOCKED') return send(403, 'Full report access is locked.');
      return send(error.code === 'ENOENT' && request.method === 'GET' ? 404 : 500,
        'Report operation failed.');
    }
  });
}
