import { randomUUID } from 'node:crypto';

export const scanJobSchema = `
  CREATE TABLE IF NOT EXISTS fixture_scan_jobs (
    id uuid PRIMARY KEY,
    request_key text NOT NULL UNIQUE,
    fixture_sha256 text NOT NULL,
    state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    attempts integer NOT NULL DEFAULT 0,
    lease_id uuid,
    lease_until timestamptz,
    error_code text
  );
  DO $migration$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = 'fixture_scan_jobs'::regclass
        AND conname = 'fixture_scan_jobs_state_check'
        AND pg_get_constraintdef(oid) NOT LIKE '%cancelled%'
    ) THEN
      ALTER TABLE fixture_scan_jobs DROP CONSTRAINT fixture_scan_jobs_state_check,
        ADD CONSTRAINT fixture_scan_jobs_state_check
          CHECK (state IN ('queued', 'running', 'completed', 'failed', 'cancelled'));
    END IF;
  END
  $migration$;
  CREATE INDEX IF NOT EXISTS fixture_scan_jobs_history_idx ON fixture_scan_jobs (created_at DESC, id);
  CREATE INDEX IF NOT EXISTS fixture_scan_jobs_ready_idx
    ON fixture_scan_jobs (created_at, id) WHERE state IN ('queued', 'running');
`;

export function postgresScanJobs(pool) {
  return {
    async submit(key, fingerprint) {
      const { rows } = await pool.query(`
        INSERT INTO fixture_scan_jobs (id, request_key, fixture_sha256)
        VALUES ($1, $2, $3)
        ON CONFLICT (request_key) DO UPDATE SET request_key = EXCLUDED.request_key
        RETURNING id, state, fixture_sha256, error_code
      `, [randomUUID(), key, fingerprint]);
      return rows[0];
    },
    async list() {
      const { rows } = await pool.query(
        'SELECT id, state, created_at FROM fixture_scan_jobs ORDER BY created_at DESC, id LIMIT 20',
      );
      return rows;
    },
    async status(id) {
      const { rows } = await pool.query(
        'SELECT id, state, error_code FROM fixture_scan_jobs WHERE id = $1', [id],
      );
      return rows[0];
    },
    async cancel(id) {
      const { rows } = await pool.query(`
        UPDATE fixture_scan_jobs SET state = 'cancelled', lease_id = NULL, lease_until = NULL
        WHERE id = $1 AND state IN ('queued', 'running')
        RETURNING id, state, error_code
      `, [id]);
      return rows[0] ?? this.status(id);
    },
    async claim() {
      await pool.query(`
        UPDATE fixture_scan_jobs SET state = 'failed', error_code = 'retry-limit', lease_id = NULL, lease_until = NULL
        WHERE state = 'running' AND attempts >= 3 AND lease_until <= clock_timestamp()
      `);
      const { rows } = await pool.query(`
        WITH next_job AS (
          SELECT id FROM fixture_scan_jobs
          WHERE state = 'queued' OR (state = 'running' AND attempts < 3 AND lease_until <= clock_timestamp())
          ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        UPDATE fixture_scan_jobs AS job SET state = 'running', attempts = attempts + 1,
          lease_id = $1, lease_until = clock_timestamp() + interval '30 seconds'
        FROM next_job WHERE job.id = next_job.id
        RETURNING job.id, job.lease_id, job.fixture_sha256
      `, [randomUUID()]);
      return rows[0];
    },
    async finish(job, reportJson, errorCode) {
      const result = await pool.query(`
        WITH finished AS (
          UPDATE fixture_scan_jobs
          SET state = CASE WHEN $3::text IS NULL THEN 'completed' ELSE 'failed' END,
            error_code = $3, lease_id = NULL, lease_until = NULL
          WHERE id = $1 AND lease_id = $2 AND state = 'running' AND lease_until > clock_timestamp()
          RETURNING id
        ), stored AS (
          INSERT INTO scanner_reports (id, report_json)
          SELECT id, $4 FROM finished WHERE $3 IS NULL
        )
        SELECT id FROM finished
      `, [job.id, job.lease_id, errorCode, reportJson]);
      return result.rowCount === 1;
    },
  };
}
