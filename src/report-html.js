const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => entities[character]);

export function reportPage(title, content, { formAction = "'none'" } = {}) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action ${escapeHtml(formAction)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
body { font: 1rem/1.6 system-ui, sans-serif; background: #f4f6f9; color: #17233a; }
main { max-width: 44rem; margin: 3rem auto; padding: 0 1rem; overflow-wrap: anywhere; }
article { padding: 1rem 1.5rem; margin: 1rem 0; background: white; border: 1px solid #d8dfea; border-radius: .75rem; }
h2 { margin: 0; font-size: 1.125rem; }
</style>
<main>
${content}</main>
</html>\n`;
}
