import { copyScript, copyScriptPolicy } from './report-copy.js';

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => entities[character]);

export function reportPage(title, content, { formAction = "'none'", styles = '', copyControls = false } = {}) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action ${escapeHtml(formAction)}${copyControls ? '; ' + escapeHtml(copyScriptPolicy) : ''}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font: 1rem/1.55 system-ui, sans-serif; background: #f0f5f2; color: #172c29; }
  main { max-width: 64rem; margin: clamp(1rem, 4vw, 3rem) auto; padding: 0 1rem; overflow-wrap: anywhere; }
  h1, h2, h3, p { margin: 0 0 .65rem; }
  h2 { font-size: 1.2rem; }
  h3 { font-size: 1.05rem; }
  a { color: #116452; text-underline-offset: .2em; }
  :focus-visible { outline: 3px solid #167661; outline-offset: 3px; }
  .report-header { padding: clamp(1.35rem, 5vw, 3rem); color: #fff; background: linear-gradient(118deg, #102f2d, #184c41); border-radius: 1rem; }
  .report-header h1 { margin: .35rem 0; font: 700 clamp(2rem, 6vw, 3.6rem)/1.1 Georgia, serif; }
  .report-header p { color: #d4ebe5; }
  .report-header .hero-link { display: inline-block; margin: .5rem .8rem; color: #e1f4ed; }
  .report-brand { font-size: .8rem; letter-spacing: .11em; text-transform: uppercase; }
  .panel, article { padding: clamp(1rem, 3vw, 1.5rem); margin: 1rem 0; background: white; border: 1px solid #ceddd7; border-radius: .85rem; }
  .panel > :last-child, article > :last-child { margin-bottom: 0; }
  .layout { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: 1rem; }
  .history { padding: 0; margin: .75rem 0; list-style: none; }
  .history li { padding: .65rem 0; border-bottom: 1px solid #e1ebe6; }
  .history time { display: block; color: #405b55; font-size: .8rem; }
  form { margin: 1rem 0 0; }
  form label { display: block; margin-bottom: .65rem; font-weight: 650; }
  select { display: block; width: 100%; margin-top: .2rem; }
  select, button { font: inherit; border: 1px solid #94afa4; border-radius: .55rem; padding: .55rem .75rem; }
  button { cursor: pointer; background: #116452; border-color: #116452; color: white; font-weight: 650; }
  button:hover { background: #0c473b; }
  .copy-actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .5rem; margin: .75rem 0; }
  .copy-action { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .35rem; min-width: 0; }
  .copy-action button {
    display: inline-flex; align-items: center; justify-content: center; gap: .42rem;
    min-height: 2.65rem; padding: .42rem .75rem; border-radius: .65rem;
    background: #f4faf7; border-color: #b9d2c7; color: #175645; font-size: .88rem;
    transition: background-color 180ms ease, border-color 180ms ease, color 180ms ease,
      box-shadow 180ms ease, transform 150ms ease;
  }
  .copy-action button:hover { background: #e8f5ee; border-color: #86ab9b; box-shadow: 0 3px 10px #173f3014; }
  .copy-action button:active { transform: scale(.97); }
  .copy-action button[data-copy-state="success"] { background: #d8f2e4; border-color: #65a887; color: #154a35; }
  .copy-icon, .copy-label { display: inline-grid; place-items: center; }
  .copy-icon { flex: 0 0 1.1rem; width: 1.1rem; height: 1.1rem; }
  .copy-icon span, .copy-label span {
    grid-area: 1 / 1; transition: opacity 160ms ease, transform 200ms cubic-bezier(.2,.75,.3,1);
  }
  .copy-sheets { position: relative; width: .65rem; height: .72rem; border: 1.4px solid currentColor; border-radius: .14rem; }
  .copy-sheets::before {
    content: ''; position: absolute; width: .56rem; height: .6rem; left: -.24rem; top: -.24rem;
    border: 1.4px solid currentColor; border-right: 0; border-bottom: 0; border-radius: .14rem;
  }
  .copy-check {
    width: .65rem; height: .38rem; border: solid currentColor; border-width: 0 0 2px 2px;
    opacity: 0; transform: translateY(3px) rotate(-45deg) scale(.75);
  }
  .copy-confirmation { opacity: 0; transform: translateY(4px); }
  [data-copy-state="success"] .copy-sheets,
  [data-copy-state="success"] .copy-default-label { opacity: 0; transform: translateY(-4px); }
  [data-copy-state="success"] .copy-check { opacity: 1; transform: translateY(-1px) rotate(-45deg) scale(1); }
  [data-copy-state="success"] .copy-confirmation { opacity: 1; transform: translateY(0); }
  .copy-action [role="status"] {
    position: absolute; width: 1px; height: 1px; padding: 0; overflow: hidden;
    clip-path: inset(50%); white-space: nowrap; font-size: .85rem;
  }
  .copy-action:has([data-copy-state="manual"]) [role="status"] {
    position: static; width: auto; height: auto; clip-path: none; white-space: normal;
  }
  .copy-action textarea {
    flex-basis: 100%; min-width: 0; min-height: 4.5rem; padding: .45rem;
    font: inherit; border: 1px solid #adc8bc; border-radius: .45rem;
  }
  @media (prefers-reduced-motion: reduce) {
    .copy-action button, .copy-icon span, .copy-label span { transition: none; }
  }
  summary { cursor: pointer; font-weight: 700; }
  details[open] > summary { margin-bottom: .75rem; }
  .filter-bar { display: flex; flex-wrap: wrap; gap: .45rem; padding: 0; margin: .75rem 0; border: 0; }
  .filter-bar legend { padding: 0; margin-bottom: .4rem; font-weight: 650; }
  .filter-bar label { display: inline-flex; gap: .3rem; align-items: center; padding: .35rem .65rem; border: 1px solid #b7ccc3; border-radius: 2rem; background: white; cursor: pointer; }
  .filter-bar label:has(:checked) { background: #d8efe5; border-color: #377a68; }
  .filter-bar input { accent-color: #116452; }
  .finding-browser:has([value="fail"]:checked) article:not([data-status="fail"]),
  .finding-browser:has([value="pass"]:checked) article:not([data-status="pass"]),
  .finding-browser:has([value="not-applicable"]:checked) article:not([data-status="not-applicable"]),
  .finding-browser:has([value="improvement"]:checked) article:not([data-status="improvement"]),
  .finding-browser:has([value="regression"]:checked) article:not([data-status="regression"]),
  .finding-browser:has([value="other"]:checked) article:is([data-status="regression"], [data-status="improvement"]) { display: none; }
  .finding-status { display: inline-block; border-radius: 2rem; background: #e4eee9; padding: .15rem .55rem; font-size: .85rem; margin-right: .5rem; }
  [data-status="fail"] .finding-status { background: #fae3dd; color: #813322; }
  [data-status="pass"] .finding-status { background: #d8efe5; color: #145545; }
  @media print {
    body, .report-header { background: white; color: #172c29; }
    .report-header { padding: 0; }
    .report-header p { color: #405b55; }
    main { margin: 0; max-width: none; }
    .filter-bar, .report-downloads, .copy-actions { display: none; }
    article, .panel { break-inside: avoid; }
  }
${styles}
</style>
<main>
${content}</main>
${copyControls ? `<script type="text/javascript">${copyScript}</script>` : ''}
</html>\n`;
}

export function reportFilters(legend, choices) {
  if (choices.length < 2) return '';
  return `<fieldset class="filter-bar"><legend>${escapeHtml(legend)}</legend>
<label><input type="radio" name="finding-filter" value="all" checked> All</label>
${choices.map(([value, label]) =>
    `<label><input type="radio" name="finding-filter" value="${escapeHtml(value)}"> ${escapeHtml(label)}</label>`).join('\n')}
</fieldset>`;
}

export function reportCopyButton(label, text) {
  return `<span class="copy-action"><button type="button" data-copy-text="${escapeHtml(text)}">
<span class="copy-icon" aria-hidden="true"><span class="copy-sheets"></span><span class="copy-check"></span></span>
<span class="copy-label"><span class="copy-default-label">${escapeHtml(label)}</span><span class="copy-confirmation" aria-hidden="true">Copied</span></span>
</button>
<span role="status"></span></span>`;
}
