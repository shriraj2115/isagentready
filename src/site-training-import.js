import { validateRemediationDataset } from './remediation-candidate.js';

const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

/** Import only reviewed outcome fields. Operators retain permission records privately. */
export function siteTrainingDataset({ sites }) {
  if (!Array.isArray(sites) || sites.length < 2) throw new Error('At least two independent sites are required');
  const seen = new Set();
  const rows = [];
  for (const site of sites) {
    if (!identifier(site?.id) || seen.has(site.id) || !identifier(site.templateGroup) ||
        site.trainingAuthorized !== true || !identifier(site.permissionRecord) ||
        !Array.isArray(site.outcomes) || !site.outcomes.length) throw new Error('Invalid site or missing training permission record');
    seen.add(site.id);
    for (const outcome of site.outcomes) {
      if (!identifier(outcome?.id) || !identifier(outcome.ruleId)) throw new Error('Invalid outcome identifier');
      rows.push({ id: site.id + ':' + outcome.id, group: site.templateGroup, split: site.split,
        ruleId: outcome.ruleId, ruleVersion: outcome.ruleVersion, improved: outcome.improved });
    }
  }
  const dataset = { version: 1, source: 'authorized-labeled', rows };
  validateRemediationDataset(dataset);
  return dataset;
}
