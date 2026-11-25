import { benchmarkFingerprint } from './benchmark-fingerprint.js';
import pairs from '../benchmark/discovery-pairs.json' with { type: 'json' };
import { verifyContactTask, verifyPrivacyTask } from './contact-task.js';

const tasks = {
  contact: { verify: verifyContactTask, target: '/support/contact' },
  privacy: { verify: verifyPrivacyTask, target: '/legal/privacy' },
};

const results = pairs.map(({ id, task, before, after, expected }) => {
  const { verify, target } = tasks[task];
  const prior = verify(before, target);
  const current = verify(after, target);
  let transition = 'unchanged';
  if (prior !== current) {
    if (prior === 'success') transition = 'regression';
    else if (current === 'success') transition = 'improvement';
    else transition = 'changed-failure';
  }
  return {
    id, task, before: prior, after: current, transition,
    matched: prior === expected[0] && current === expected[1],
  };
});

const targets = Object.fromEntries(Object.entries(tasks).map(([id, { target }]) => [id, target]));
const mismatches = results.filter(({ matched }) => !matched).length;
process.stdout.write(JSON.stringify({
  suite: 'paired-static-discovery', version: 1,
  inputSha256: benchmarkFingerprint({ pairs, targets }), total: results.length, mismatches, results,
}, null, 2) + '\n');
if (mismatches) process.exitCode = 2;
