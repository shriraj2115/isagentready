import { reportFile } from './filesystem-report-store.js';
import { postgresReportStore } from './postgres-report-store.js';

const id = process.argv[2];
const connection = process.env.ISAGENTREADY_DATABASE_URL;
if (process.argv.length !== 3 || !reportFile.test(id + '.json') || !connection) {
  process.stderr.write('Set ISAGENTREADY_DATABASE_URL and run node src/grant-fixture-report.js <report-id>.\n');
  process.exitCode = 1;
} else {
  let store;
  try {
    store = await postgresReportStore(connection);
    if (await store.grantReportAccess(id)) {
      process.stdout.write(JSON.stringify({ reportId: id, access: 'granted' }) + '\n');
    } else {
      process.stderr.write('Report not found.\n');
      process.exitCode = 1;
    }
  } catch {
    process.stderr.write('Could not grant fixture report access.\n');
    process.exitCode = 1;
  } finally {
    await store?.close();
  }
}
