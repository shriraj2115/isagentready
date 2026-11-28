import { randomUUID } from 'node:crypto';

export const scanJobSchema = `
  CREATE TABLE IF NOT EXISTS fixture_scan_jobs (
    id uuid PRIMARY KEY,
    workspace_id text NOT NULL DEFAULT '',
    request_key text NOT NULL,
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
    IF NOT EXISTS (
      SELECT 1 FROM pg_attribute WHERE attrelid = 'fixture_scan_jobs'::regclass
        AND attname = 'workspace_id' AND NOT attisdropped
    ) THEN
      ALTER TABLE fixture_scan_jobs ADD COLUMN workspace_id text NOT NULL DEFAULT '';
    END IF;
    IF EXISTS (
      SELECT 1 FROM pg_constraint WHERE conrelid = 'fixture_scan_jobs'::regclass
        AND conname = 'fixture_scan_jobs_request_key_key'
    ) THEN
      ALTER TABLE fixture_scan_jobs DROP CONSTRAINT fixture_scan_jobs_request_key_key;
    END IF;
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
  CREATE TABLE IF NOT EXISTS fixture_workspace_scan_rate (
    workspace_id text PRIMARY KEY,
    window_started_at timestamptz NOT NULL,
    request_count bigint NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS fixture_scan_jobs_workspace_key_idx
    ON fixture_scan_jobs (workspace_id, request_key);
  CREATE INDEX IF NOT EXISTS fixture_scan_jobs_workspace_history_idx
    ON fixture_scan_jobs (workspace_id, created_at DESC, id);
  CREATE INDEX IF NOT EXISTS fixture_scan_jobs_ready_idx
    ON fixture_scan_jobs (created_at, id) WHERE state IN ('queued', 'running');
  CREATE INDEX IF NOT EXISTS fixture_scan_jobs_workspace_active_idx
    ON fixture_scan_jobs (workspace_id) WHERE state IN ('queued', 'running');
`;

const monthlyPeriod = `
  WITH period AS (
    SELECT date_trunc('month', statement_timestamp() AT TIME ZONE 'UTC') AS start_utc
  ), bounds AS (
    SELECT start_utc AT TIME ZONE 'UTC' AS starts_at,
      (start_utc + interval '1 month') AT TIME ZONE 'UTC' AS resets_at
    FROM period
  )
`;

export function postgresScanJobs({ pool, admissionPool, workerPool, maxPending, maxPendingPerWorkspace, maxRequestsPerMinute, monthlyLimits }) {
  return {
    async monthlyUsage(workspace) {
      const { rows: [usage] } = await pool.query(`
        ${monthlyPeriod}
        SELECT starts_at, resets_at, (
          SELECT count(*)::float8 FROM fixture_scan_jobs
          WHERE workspace_id = $1 AND created_at >= starts_at AND created_at < resets_at
        ) AS used
        FROM bounds
      `, [workspace]);
      const limit = monthlyLimits.get(workspace) ?? null;
      return {
        used: usage.used, limit,
        remaining: limit === null ? null : Math.max(0, limit - usage.used),
        startsAt: usage.starts_at, resetsAt: usage.resets_at,
      };
    },
    async takeWorkspaceSubmission(workspace) {
      const { rowCount } = await admissionPool.query(`
        INSERT INTO fixture_workspace_scan_rate AS rate (workspace_id, window_started_at, request_count)
        VALUES ($1, statement_timestamp(), 1)
        ON CONFLICT (workspace_id) DO UPDATE
        SET window_started_at = CASE
              WHEN rate.window_started_at <= statement_timestamp() - interval '1 minute'
              THEN statement_timestamp() ELSE rate.window_started_at END,
            request_count = CASE
              WHEN rate.window_started_at <= statement_timestamp() - interval '1 minute'
              THEN 1 ELSE rate.request_count + 1 END
        WHERE rate.window_started_at <= statement_timestamp() - interval '1 minute'
          OR rate.request_count < $2::bigint
        RETURNING 1
      `, [workspace, maxRequestsPerMinute]);
      return rowCount === 1;
    },
    async submit(key, fingerprint, workspace = '') {
      const client = await admissionPool.connect();
      try {
        await client.query('BEGIN');
        // Queue capacity and monthly usage share one transaction across API instances.
        await client.query('SELECT pg_advisory_xact_lock(441906248)');
        const existing = await client.query(`
          SELECT id, state, fixture_sha256, error_code FROM fixture_scan_jobs
          WHERE request_key = $1 AND workspace_id = $2
        `, [key, workspace]);
        let job = existing.rows[0];
        if (!job) {
          const { rows: [capacity] } = await client.query(`
            SELECT EXISTS (
              SELECT 1 FROM fixture_scan_jobs WHERE state IN ('queued', 'running')
              OFFSET $1 LIMIT 1
            ) AS full,
            CASE WHEN $2 = '' THEN false ELSE EXISTS (
              SELECT 1 FROM fixture_scan_jobs
              WHERE workspace_id = $2 AND state IN ('queued', 'running')
              OFFSET $3 LIMIT 1
            ) END AS workspace_full
          `, [maxPending - 1, workspace, maxPendingPerWorkspace - 1]);
          if (capacity.workspace_full) {
            throw Object.assign(new Error('Workspace scan queue is full'), { code: 'WORKSPACE_QUEUE_FULL' });
          }
          if (!capacity.full) {
            let admittedAt = null;
            const monthlyLimit = monthlyLimits.get(workspace);
            if (monthlyLimit !== undefined) {
              const { rows: [usage] } = await client.query(`
                ${monthlyPeriod}
                SELECT statement_timestamp()::text AS admitted_at, resets_at,
                  EXISTS (
                    SELECT 1 FROM fixture_scan_jobs
                    WHERE workspace_id = $1 AND created_at >= starts_at AND created_at < resets_at
                    OFFSET $2 LIMIT 1
                  ) AS full
                FROM bounds
              `, [workspace, monthlyLimit - 1]);
              if (usage.full) {
                throw Object.assign(new Error('Workspace monthly scan quota exhausted'), {
                  code: 'WORKSPACE_MONTHLY_QUOTA', resetsAt: usage.resets_at,
                });
              }
              admittedAt = usage.admitted_at;
            }
            const inserted = await client.query(`
              INSERT INTO fixture_scan_jobs (id, request_key, fixture_sha256, workspace_id, created_at)
              VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, clock_timestamp()))
              RETURNING id, state, fixture_sha256, error_code
            `, [randomUUID(), key, fingerprint, workspace, admittedAt]);
            job = inserted.rows[0];
          }
        }
        await client.query('COMMIT');
        return job;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },
    async list(workspace = '', { before = null, limit = 20 } = {}) {
      const { rows } = await pool.query(`
        WITH cursor AS (
          SELECT created_at, id FROM fixture_scan_jobs
          WHERE workspace_id = $1 AND id = $2::uuid
        )
        SELECT job.id, job.state, job.created_at, job.error_code
        FROM fixture_scan_jobs AS job
        WHERE job.workspace_id = $1 AND ($2::uuid IS NULL OR EXISTS (
          SELECT 1 FROM cursor
          WHERE job.created_at < cursor.created_at
            OR (job.created_at = cursor.created_at AND job.id > cursor.id)
        ))
        ORDER BY job.created_at DESC, job.id
        LIMIT $3
      `, [workspace, before, limit]);
      return rows;
    },
    async status(id, workspace = '') {
      const { rows } = await pool.query(
        'SELECT id, state, error_code FROM fixture_scan_jobs WHERE id = $1 AND workspace_id = $2', [id, workspace],
      );
      return rows[0];
    },
    async queueSnapshot() {
      const { rows: [snapshot] } = await pool.query(`
        SELECT count(*) FILTER (WHERE state = 'queued')::float8 AS queued,
          count(*) FILTER (WHERE state = 'running')::float8 AS running,
          count(*) FILTER (WHERE state = 'running' AND lease_until <= statement_timestamp())::float8
            AS "expiredLeases",
          floor(extract(epoch FROM (statement_timestamp() - min(created_at) FILTER (WHERE state = 'queued'))))::float8
            AS "oldestQueuedAgeSeconds"
        FROM fixture_scan_jobs WHERE state IN ('queued', 'running')
      `);
      if (snapshot.oldestQueuedAgeSeconds !== null) {
        snapshot.oldestQueuedAgeSeconds = Math.max(0, snapshot.oldestQueuedAgeSeconds);
      }
      return { ...snapshot, capacity: maxPending };
    },
    async cancel(id, workspace = '') {
      const { rows } = await pool.query(`
        UPDATE fixture_scan_jobs SET state = 'cancelled', lease_id = NULL, lease_until = NULL
        WHERE id = $1 AND workspace_id = $2 AND state IN ('queued', 'running')
        RETURNING id, state, error_code
      `, [id, workspace]);
      return rows[0] ?? this.status(id, workspace);
    },
    async claim() {
      await workerPool.query(`
        WITH expired AS (
          SELECT id FROM fixture_scan_jobs
          WHERE state = 'running' AND attempts >= 3 AND lease_until <= clock_timestamp()
          FOR UPDATE SKIP LOCKED
        )
        UPDATE fixture_scan_jobs AS job
        SET state = 'failed', error_code = 'retry-limit', lease_id = NULL, lease_until = NULL
        FROM expired WHERE job.id = expired.id
      `);
      const { rows } = await workerPool.query(`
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
      const result = await workerPool.query(`
        WITH finished AS (
          UPDATE fixture_scan_jobs
          SET state = CASE WHEN $3::text IS NULL THEN 'completed' ELSE 'failed' END,
            error_code = $3, lease_id = NULL, lease_until = NULL
          WHERE id = $1 AND lease_id = $2 AND state = 'running' AND lease_until > clock_timestamp()
          RETURNING id, workspace_id
        ), stored AS (
          INSERT INTO scanner_reports (id, report_json, workspace_id)
          SELECT id, $4, workspace_id FROM finished WHERE $3 IS NULL
        )
        SELECT id FROM finished
      `, [job.id, job.lease_id, errorCode, reportJson]);
      return result.rowCount === 1;
    },
  };
}
