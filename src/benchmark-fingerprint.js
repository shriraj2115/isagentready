import { createHash } from 'node:crypto';

/** Fingerprint the ordered suite inputs and ground truth, independent of file whitespace. */
export function benchmarkFingerprint(inputs) {
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}
