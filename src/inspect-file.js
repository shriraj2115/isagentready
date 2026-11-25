import { createReadStream } from 'node:fs';
import { MAX_DOCUMENT_BYTES } from './static-evidence.js';

import { buildStaticReport } from './static-report.js';

async function inspectFile(path) {
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > MAX_DOCUMENT_BYTES) throw new RangeError('HTML exceeds the static inspection byte limit');
    chunks.push(chunk);
  }

  return buildStaticReport(Buffer.concat(chunks, size));
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node src/inspect-file.js <utf8-html-file>');
  const report = await inspectFile(process.argv[2]);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
