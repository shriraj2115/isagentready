import robotsParser from 'robots-parser';
import { normalizeScanUrl } from './scan-url.js';

export const CRAWLER_NAME = 'IsAgentReadyBot';
export const CRAWLER_USER_AGENT = `${CRAWLER_NAME}/0.1`;
export const MAX_ROBOTS_BYTES = 500 * 1024;

/**
 * Construct policy for one scan and one origin. The worker supplies a bounded,
 * egress-controlled loader that returns { status, body } and rejects redirects.
 */
export function createCrawlerPolicy(input, loadRobots) {
  const origin = new URL(normalizeScanUrl(input)).origin;
  const robotsUrl = new URL('/robots.txt', origin).href;
  let policy;

  return async function authorize(target, signal) {
    signal.throwIfAborted();
    const url = new URL(normalizeScanUrl(target));
    if (url.origin !== origin) return false;
    policy ??= readPolicy();
    const rules = await policy;
    signal.throwIfAborted();
    return rules?.isAllowed(url.href, CRAWLER_NAME) === true;

    async function readPolicy() {
      const { status, body } = await loadRobots(robotsUrl, signal);
      if (status === 404 || status === 410) return robotsParser(robotsUrl, '');
      if (status !== 200 || !Buffer.isBuffer(body) || body.length > MAX_ROBOTS_BYTES) {
        return undefined;
      }
      let text;
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(body);
      } catch {
        return undefined;
      }
      return robotsParser(robotsUrl, text);
    }
  };
}
