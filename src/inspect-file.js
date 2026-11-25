import { createReadStream } from 'node:fs';
import { MAX_DOCUMENT_BYTES, inspectHtml } from './static-evidence.js';

async function inspectFile(path) {
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > MAX_DOCUMENT_BYTES) throw new RangeError('HTML exceeds the static inspection byte limit');
    chunks.push(chunk);
  }

  const html = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
  return {
    schemaVersion: 1,
    scope: 'offline-static-html',
    findings: inspectHtml(html),
  };
}

try {
  if (process.argv.length !== 3) throw new Error('Usage: node src/inspect-file.js <utf8-html-file>');
  const report = await inspectFile(process.argv[2]);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
