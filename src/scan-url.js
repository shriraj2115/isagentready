import { isIP } from 'node:net';

/** Normalize a candidate URL before a future isolated fetch worker sees it. */
export function normalizeScanUrl(input) {
  if (typeof input !== 'string' || input.length > 2048 || /[\s\u0000-\u001f\u007f\\]/u.test(input)) {
    throw new TypeError('Expected a bounded absolute HTTP or HTTPS URL');
  }

  const authority = /^https?:\/\/([^/?#]+)/i.exec(input)?.[1];
  if (!authority || authority.includes('@') || authority.includes('%')) {
    throw new TypeError('Invalid URL authority');
  }

  const url = new URL(input);
  const hostname = url.hostname;
  const validLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (url.port || hostname.length > 253 || !hostname.includes('.') ||
      isIP(hostname) || !hostname.split('.').every((label) => validLabel.test(label)) ||
      /\.(?:localhost|local|internal|test|invalid|example|onion|arpa)$/u.test(hostname)) {
    throw new TypeError('Expected a public DNS hostname on the default HTTP or HTTPS port');
  }

  url.hash = '';
  return url.href;
}
