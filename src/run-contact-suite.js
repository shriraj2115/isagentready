import cases from '../benchmark/contact-cases.json' with { type: 'json' };
import { verifyContactTask } from './contact-task.js';

const results = cases.map(({ id, html, expected }) => {
  const actual = verifyContactTask(html, '/support/contact');
  return { id, expected, actual, matched: actual === expected };
});

const mismatches = results.filter(({ matched }) => !matched).length;
process.stdout.write(JSON.stringify({
  suite: 'controlled-contact-discovery',
  version: 1,
  total: results.length,
  mismatches,
  results,
}, null, 2) + '\n');
if (mismatches) process.exitCode = 2;
