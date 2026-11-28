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

export async function postgresReportStore(connectionString, { maxPending = 100 } = {}) {
  if (!Number.isSafeInteger(maxPending) || maxPending < 1) {
    throw new Error('Scan queue limit must be a positive integer');
  }
  const pool = reportPool(connectionString, 4);
  try {
    await pool.query(`
      SELECT pg_advisory_xact_lock(441906247);
      CREATE TABLE IF NOT EXISTS scanner_reports (
        id uuid PRIMARY KEY,
        saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
        report_json text NOT NULL CHECK (octet_length(report_json) <= 262144)
      );
      CREATE INDEX IF NOT EXISTS scanner_reports_saved_idx ON scanner_reports (saved_at DESC, id);
      ${scanJobSchema}
    `);
  } catch (error) {
    await pool.end();
    throw error;
  }
  const admissionPool = reportPool(connectionString, 2);
  return {
    jobs: postgresScanJobs(pool, admissionPool, maxPending),
    async list() {
      const { rows } = await pool.query(
        'SELECT id, saved_at AS saved FROM scanner_reports ORDER BY saved_at DESC, id LIMIT 20',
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
        WHERE current.id = $1
        ORDER BY earlier.saved_at DESC, earlier.id
        LIMIT 1
      `, [id]);
      return rows[0]?.id;
    },
    async read(id) {
      const { rows } = await pool.query('SELECT report_json FROM scanner_reports WHERE id = $1', [id]);
      if (!rows.length) throw Object.assign(new Error('Report not found'), { code: 'ENOENT' });
      return Buffer.from(rows[0].report_json, 'utf8');
    },
    async save(id, json) {
      await pool.query('INSERT INTO scanner_reports (id, report_json) VALUES ($1, $2)', [id, json]);
    },
    async close() {
      await Promise.all([pool.end(), admissionPool.end()]);
    },
  };
}
