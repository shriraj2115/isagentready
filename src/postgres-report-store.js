import { postgresScanJobs, scanJobSchema } from './postgres-scan-jobs.js';
import pg from 'pg';

function reportPool(connectionString, max) {
  const pool = new pg.Pool({ connectionString, max, connectionTimeoutMillis: 3000,
    statement_timeout: 5000, idleTimeoutMillis: 5000, allowExitOnIdle: true });
  // pg drops failed idle clients and establishes a fresh connection on demand.
  pool.on('error', () => {
    process.stderr.write('A PostgreSQL report connection closed unexpectedly.\n');
  });
  return pool;
}

function parseMonthlyLimits(config) {
  const invalid = () => new Error('Workspace monthly scan limits must be a JSON object with positive integer values');
  let limits;
  try {
    limits = JSON.parse(config);
  } catch {
    throw invalid();
  }
  if (!limits || typeof limits !== 'object' || Array.isArray(limits)) throw invalid();
  const entries = Object.entries(limits);
  for (const [workspace, limit] of entries) {
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(workspace) ||
        !Number.isSafeInteger(limit) || limit < 1) throw invalid();
  }
  return new Map(entries);
}

export async function postgresReportStore(connectionString, {
  maxPending = 100, maxPendingPerWorkspace = 10, maxRequestsPerMinute = 60, monthlyScanLimits = '{}',
} = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1) {
    throw new Error('Scan queue limit must be a positive integer');
  }
  if (!Number.isSafeInteger(maxPendingPerWorkspace) || maxPendingPerWorkspace < 1) {
    throw new Error('Workspace scan queue limit must be a positive integer');
  }
  if (!Number.isSafeInteger(maxRequestsPerMinute) || maxRequestsPerMinute < 1) {
    throw new Error('Workspace scan request limit must be a positive integer');
  }
  const monthlyLimits = parseMonthlyLimits(monthlyScanLimits);
  const pool = reportPool(connectionString, 4);
  try {
    await pool.query(`
      SELECT pg_advisory_xact_lock(441906247);
      CREATE TABLE IF NOT EXISTS scanner_reports (
        id uuid PRIMARY KEY,
        saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        workspace_id text NOT NULL DEFAULT '',
        report_json text NOT NULL CHECK (octet_length(report_json) <= 262144)
      );
      DO $migration$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_attribute WHERE attrelid = 'scanner_reports'::regclass
            AND attname = 'workspace_id' AND NOT attisdropped
        ) THEN
          ALTER TABLE scanner_reports ADD COLUMN workspace_id text NOT NULL DEFAULT '';
        END IF;
      END
      $migration$;
      CREATE INDEX IF NOT EXISTS scanner_reports_workspace_saved_idx
        ON scanner_reports (workspace_id, saved_at DESC, id);
      CREATE TABLE IF NOT EXISTS scanner_report_entitlements (
        report_id uuid PRIMARY KEY REFERENCES scanner_reports(id) ON DELETE CASCADE,
        granted_at timestamptz NOT NULL DEFAULT clock_timestamp()
      );
      ${scanJobSchema}
    `);
  } catch (error) {
    await pool.end();
    throw error;
  }
  const admissionPool = reportPool(connectionString, 2);
  const workerPool = reportPool(connectionString, 2);
  async function readReport(id, workspace, entitled) {
    const { rows: [row] } = await pool.query(entitled ? `
      SELECT CASE WHEN entitlement.report_id IS NOT NULL THEN report.report_json END AS report_json
      FROM scanner_reports AS report
      LEFT JOIN scanner_report_entitlements AS entitlement ON entitlement.report_id = report.id
      WHERE report.id = $1 AND report.workspace_id = $2
    ` : 'SELECT report_json FROM scanner_reports WHERE id = $1 AND workspace_id = $2', [id, workspace]);
    if (!row) throw Object.assign(new Error('Report not found'), { code: 'ENOENT' });
    if (row.report_json === null) throw Object.assign(new Error('Report is locked'), { code: 'REPORT_LOCKED' });
    return Buffer.from(row.report_json, 'utf8');
  }
  return {
    jobs: postgresScanJobs({ pool, admissionPool, workerPool, maxPending, maxPendingPerWorkspace, maxRequestsPerMinute, monthlyLimits }),
    async list() {
      const { rows } = await pool.query(
        `SELECT id, saved_at AS saved FROM scanner_reports
         WHERE workspace_id = '' ORDER BY saved_at DESC, id LIMIT 20`,
      );
      return rows;
    },
    async previousReportId(id) {
      const { rows } = await pool.query(`
        SELECT earlier.id
        FROM scanner_reports AS current
        JOIN scanner_reports AS earlier ON
          earlier.saved_at < current.saved_at OR
          (earlier.saved_at = current.saved_at AND earlier.id > current.id)
        WHERE current.id = $1 AND current.workspace_id = '' AND earlier.workspace_id = ''
        ORDER BY earlier.saved_at DESC, earlier.id
        LIMIT 1
      `, [id]);
      return rows[0]?.id;
    },
    read: (id, workspace = '') => readReport(id, workspace, false),
    readEntitled: (id, workspace = '') => readReport(id, workspace, true),
    async grantReportAccess(id) {
      const { rows: [{ found }] } = await pool.query(`
        WITH target AS (SELECT id FROM scanner_reports WHERE id = $1), granted AS (
          INSERT INTO scanner_report_entitlements (report_id) SELECT id FROM target
          ON CONFLICT (report_id) DO NOTHING
        )
        SELECT EXISTS (SELECT 1 FROM target) AS found
      `, [id]);
      return found;
    },
    async save(id, json) {
      await pool.query('INSERT INTO scanner_reports (id, report_json) VALUES ($1, $2)', [id, json]);
    },
    async close() {
      await Promise.all([pool.end(), admissionPool.end(), workerPool.end()]);
    },
  };
}
