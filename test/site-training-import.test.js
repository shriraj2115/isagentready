import test from 'node:test';
import assert from 'node:assert/strict';
import { siteTrainingDataset } from '../src/site-training-import.js';
import { candidateFromDataset, validateRemediationDataset } from '../src/remediation-candidate.js';

test('multi-site import feeds trainer, excludes raw fields and rejects missing grants and template leakage', () => {
  const sites = ['train', 'holdout'].map(split => ({ id: split, templateGroup: split, split, trainingAuthorized: true,
    permissionRecord: 'private-grant', outcomes: [{ id: 'case', ruleId: 'document-title', ruleVersion: 1, improved: true, html: '<secret>' }] }));
  const dataset = siteTrainingDataset({ sites });
  assert.doesNotMatch(JSON.stringify(dataset), /secret|private-grant/);
  assert.equal(candidateFromDataset({ ...validateRemediationDataset(dataset), source: dataset.source }).trainingRows, 1);
  assert.throws(() => siteTrainingDataset({ sites: [sites[0], { ...sites[1], trainingAuthorized: false }] }), /permission/);
  assert.throws(() => siteTrainingDataset({ sites: [sites[0], { ...sites[1], templateGroup: 'train' }] }), /overlap/);
});
