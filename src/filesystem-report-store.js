import { opendir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readBoundedFile, saveReport } from './report-file.js';

export const reportFile = /^([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\.json$/;

export function filesystemReportStore(directory) {
  return {
    async list() {
      const recent = [];
      for await (const entry of await opendir(directory)) {
        const id = reportFile.exec(entry.name)?.[1];
        if (!id || !entry.isFile()) continue;
        const info = await stat(join(directory, entry.name)).catch((error) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (!info) continue;
        recent.push({ id, saved: info.mtimeMs });
        recent.sort((left, right) => right.saved - left.saved || left.id.localeCompare(right.id));
        if (recent.length > 20) recent.pop();
      }
      return recent;
    },
    read(id) {
      return readBoundedFile(join(directory, id + '.json'), 256 * 1024);
    },
    save(id, json) {
      return saveReport(join(directory, id + '.json'), json);
    },
  };
}
