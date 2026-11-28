import { createHash } from 'node:crypto';

export function reportDigest(report) {
  return createHash('sha256').update(JSON.stringify(report)).digest('hex');
}

/** Detect accidental edits to local reports. This checksum is unsigned. */
export function addReportIntegrity(report) {
  return { ...report, integrity: { version: 1, sha256: reportDigest(report) } };
}

export function verifyReportIntegrity(report) {
  if (!Object.hasOwn(report, 'integrity')) return;
  const { integrity, ...payload } = report;
  if (integrity?.version !== 1 || integrity.sha256 !== reportDigest(payload)) {
    throw new Error('Report integrity check failed');
  }
}
