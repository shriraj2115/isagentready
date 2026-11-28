import { escapeHtml, reportPage } from './report-html.js';

function webOrigin(value) {
  if (typeof value !== 'string') return null;
  const url = URL.parse(value);
  return url && ['https:', 'http:'].includes(url.protocol) ? url.origin : null;
}

export function summarizeExternalRequests(site, har) {
  const origin = webOrigin(site);
  if (!origin || !Array.isArray(har?.log?.entries)) throw new Error('Expected a site URL and a HAR with log.entries');
  const groups = new Map();
  let excluded = 0;
  for (const entry of har.log.entries) {
    const destination = webOrigin(entry?.request?.url);
    if (!destination) { excluded++; continue; }
    if (destination === origin) continue;
    const group = groups.get(destination) ?? { origin: destination, requests: 0, redirects: 0, errors: 0, unknown: 0, slowestMs: null };
    group.requests++;
    const status = entry.response?.status;
    if (!Number.isInteger(status) || status < 100 || status > 599) group.unknown++;
    else if ([301, 302, 303, 307, 308].includes(status)) group.redirects++;
    else if (status >= 400) group.errors++;
    if (Number.isFinite(entry.time) && entry.time >= 0) {
      group.slowestMs = Math.max(group.slowestMs ?? 0, Math.round(entry.time));
    }
    groups.set(destination, group);
  }
  return { origin, excluded, groups: [...groups.values()].sort((a, b) => b.errors - a.errors || b.requests - a.requests || a.origin.localeCompare(b.origin)) };
}

export function renderExternalRequests({ origin, excluded, groups }) {
  const cards = groups.map(g => `<article><h3>${escapeHtml(g.origin)}</h3>
<p>${g.requests} requests · ${g.redirects} redirects · ${g.errors} HTTP errors · ${g.unknown} without a usable status</p>
<p>Slowest recorded request · ${g.slowestMs === null ? 'Timing unavailable' : g.slowestMs + ' ms'}</p></article>`).join('');
  return reportPage('External dependencies', `<header class="report-header"><p class="report-brand">IsAgentReady</p>
<h1>External dependencies</h1><p>Browser network capture · ${escapeHtml(origin)}</p></header>
<section class="panel"><h2>What happened during this recording?</h2>
<p>${groups.length} other HTTP origins appeared in the supplied HAR. ${excluded} entries lacked a usable HTTP destination.</p>
<p>Interpret errors alongside the step being performed. A failed analytics request and a failed checkout request can have very different effects. A successful HTTP response alone cannot confirm an order.</p></section>${cards}`);
}
