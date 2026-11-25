import { createReadStream } from 'node:fs';
import { link, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export async function readBoundedFile(path, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > limit) throw new RangeError('Input exceeds the byte limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function saveReport(path, json) {
  const directory = await mkdtemp(join(dirname(path), '.report-'));
  const temporary = join(directory, 'report.json');
  try {
    await writeFile(temporary, json, { mode: 0o600 });
    await link(temporary, path);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
