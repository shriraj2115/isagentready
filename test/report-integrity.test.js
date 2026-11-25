import assert from 'node:assert/strict';
import test from 'node:test';
import { addReportIntegrity, verifyReportIntegrity } from '../src/report-integrity.js';

test('accepts old and intact reports, and rejects modified data or invalid metadata', () => {
  const original = { schemaVersion: 1, findings: [{ status: 'pass' }] };
  assert.doesNotThrow(() => verifyReportIntegrity(original));
  const sealed = addReportIntegrity(original);
  assert.match(sealed.integrity.sha256, /^[a-f0-9]{64}$/);
  assert.doesNotThrow(() => verifyReportIntegrity(JSON.parse(JSON.stringify(sealed, null, 2))));
  for (const altered of [
    { ...sealed, findings: [{ status: 'fail' }] },
    { ...sealed, integrity: { ...sealed.integrity, version: 2 } },
    { ...sealed, integrity: null },
  ]) assert.throws(() => verifyReportIntegrity(altered), /integrity check failed/);
});
