import { locatePricingLinks } from './contact-task.js';
import { comparePriceProfiles } from './price-task.js';
import { buildStaticReport } from './static-report.js';

export function inspectPricingJourney({ entryPath, pages, expected }) {
  const base = 'https://fixture.invalid';
  if (typeof entryPath !== 'string' || !entryPath.startsWith('/') ||
      new URL(entryPath, base).origin !== base || !pages || !Object.hasOwn(pages, entryPath) ||
      typeof pages[entryPath] !== 'string') throw new Error('Supply a captured entry page at a local URL path');
  const entry = pages[entryPath];
  const report = buildStaticReport(Buffer.from(entry));
  const candidates = locatePricingLinks(entry, entryPath);
  const journey = { version: 1, documentsRead: 1, navigationSteps: 0, candidates: candidates.length };
  if (!candidates.length) journey.navigation = 'missing-link';
  else if (candidates.length > 1) journey.navigation = 'ambiguous-links';
  else if (!Object.hasOwn(pages, candidates[0])) journey.navigation = 'destination-outside-capture';
  else {
    journey.navigation = 'destination-read';
    journey.navigationSteps = 1;
    journey.documentsRead++;
    journey.retrieval = comparePriceProfiles(pages[candidates[0]], expected);
  }
  return { ...report, pricingJourney: journey };
}
