# Production architecture

Use REST at the product boundary. The web application submits a scan,
checks its status, and retrieves reports through the API. Scanning is a
durable background job because DNS, HTTP and browser work can exceed a
request timeout. A small application can host the UI and REST handlers in
one service. PostgreSQL owns application state. Workers and training jobs
have separate execution and trust boundaries.

| Component | Responsibility |
| --- | --- |
| Web and REST API | Authenticate, enforce tenant access, validate input, apply quotas, enqueue jobs and serve reports. |
| PostgreSQL | Store scan state, report metadata and findings, job leases, verified labels, dataset lineage and model review decisions. |
| Worker broker | Lease work, accept bounded structured results and apply backpressure. Stand up a separate broker process if the API cannot keep its private worker routes isolated. |
| Isolated scanner | Acquire permitted evidence under network policy and resource limits. Receive a scoped job claim and return results to the broker. |
| Offline Docker trainer | Consume an authorized immutable dataset snapshot and produce a candidate and metrics. A separate operator workflow controls evaluation and promotion. |
| Artifact storage | Hold private snapshots and model artifacts. Start on a backed-up volume. Add an S3-compatible adapter when a shared store is needed. |

## Proposed REST and job flow

- `POST /v1/scans` accepts a target and scope and returns `202 Accepted`
  with a scan ID and status URL after a job and scan record are committed.
  Scope idempotency keys to the caller and reject reuse with a different
  request body.
- `GET /v1/scans/{id}` returns queued, running, completed, failed or
  cancelled status. Poll with backoff initially.
- `GET /v1/reports/{id}` returns the versioned evidence, score scope and
  verification guidance after checking the caller's access.
- Use short-lived, job-scoped credentials on private broker calls to claim,
  renew or complete a job. Workers have neither PostgreSQL credentials nor
  artifact-store or training secrets. A short lease can be retried, so
  report writes and completions must be idempotent. Keep Redis or an external
  queue for the point where measurements justify moving beyond PostgreSQL.
- Keep training ingestion outside the scan API. Verified outcomes require
  explicit training permission and provenance, then flow into immutable
  snapshots and independent evaluation. Model suggestions stay advisory.

Use Docker Compose for local development and staging. Before public URL
scanning, prove independent worker egress controls and browser sandboxing,
tenant authorization, quota and timeout behavior, and backup restoration.
Keep database access private, use a separate least-privilege app role and
migration role in production, and collect queue age, scan failure rates,
latency and resource use without logging sensitive URLs. External hosting,
scaling and region choices remain contingent on S8N capacity and actual load.

## Implemented PostgreSQL slice

The local fixture service can persist reports in PostgreSQL. It keeps the
existing file-store mode and report routes. The PostgreSQL store retains JSON
as text so the existing checksum representation survives round trips; a UUID
and timestamp are indexed separately. This slice uses an operator-trusted
loopback service and development schema initialization. The local service implements the read-only route `GET /v1/reports/{id}`.
It returns the same versioned JSON as report export, with `Cache-Control:
no-store`. Invalid or missing IDs return 404. Other methods at a valid
report path return 405. Storage or integrity failure returns a generic 500.
This route shares the loopback-only operator boundary. Authenticated
production access, scan submission, job status, the broker and production
migrations remain proposed work.

To try the database locally, set a private `ISAGENTREADY_POSTGRES_PASSWORD`
and start `docker compose -f compose.postgres.yml up -d --wait`. Set
`ISAGENTREADY_DATABASE_URL` to the local database connection string and run
`node src/serve-fixture.js test/fixtures/regression-baseline.html reports`.
Use a URL-encoded password in the connection string. The database mode
uses the database for reports. The directory argument is used in file mode.
`bash test/postgres-docker.sh` verifies the full suite with an isolated,
temporary PostgreSQL instance and removes its test data on exit.

### Local fixture job integration

In PostgreSQL mode, `POST /v1/scans` accepts an empty body and a required
`Idempotency-Key` header and queues the configured fixture. Poll the
`Location` from the 202 response. Once completed, the status includes a
`reportUrl`. Reusing a key for different fixture bytes returns 409.
A queued job stores only the fixture fingerprint. If the fixture changes
before capture, the job fails instead of evaluating different bytes.

The local processor leases a job for 30 seconds and can reclaim an expired
lease up to three total claims. Completion and report insertion commit
together. A stale lease cannot complete a job. By default, the processor runs in the same loopback service as the API.
To run a separate local worker, set `ISAGENTREADY_EXTERNAL_FIXTURE_WORKER=1`
on the web service and run the following command in another terminal:

```sh
node src/run-fixture-worker.js test/fixtures/regression-baseline.html
```

Both processes need `ISAGENTREADY_DATABASE_URL` for the same database and
must use identical fixture bytes. New submissions stay queued while no
worker is running. The worker stops claiming jobs on SIGTERM or SIGINT
and waits for the current job before closing its database connections.

### Local fixture broker

For the broker mode, also set `ISAGENTREADY_FIXTURE_BROKER_TOKEN` on the
web service and the standalone worker. Use a separate random URL-safe
token of 32 to 128 characters. On the worker, set
`ISAGENTREADY_FIXTURE_BROKER_URL` to the IPv4 loopback URL printed by the
web service and omit `ISAGENTREADY_DATABASE_URL`. The startup command and
fixture path stay the same. PostgreSQL remains configured on the web
service. The worker can still run in direct PostgreSQL mode when configured
with the database URL alone.

The broker uses a separate bearer token for claiming jobs and submitting
bounded completion results. The current lease must match to commit the
result. The broker is local to this service. A production broker with
per-worker credentials, authenticated tenancy, independent egress and live
URL input remain pending.

Set `ISAGENTREADY_API_TOKEN` to a randomly generated URL-safe token of 32 to
128 characters to require `Authorization: Bearer <token>` on local REST
routes. This is a single-operator control for automation. The browser UI
keeps its existing loopback trust model. Production use still requires
authenticated principals and ownership checks for scans and reports.

In PostgreSQL mode the browser form uses the same durable job store. Its
status page displays queued, running, complete and failed states, with a
report link on completion and recovery guidance on failure.

### Isolated fixture scanner

Run `npm ci --ignore-scripts` before building the fixture scanner image.
Its build context copies only the scanner's pure-JavaScript dependencies
from that lockfile install and the fixture scanner source. Use
`bash test/fixture-scanner-docker.sh` to build, isolate and compare a scan.

The Compose job runs one controlled static fixture with no external
network interfaces, no database credentials, read-only fixture input and
a separate output mount. This independently exercises a closed network
boundary for fixture scans.

To use this scanner for queued local captures, build the image with
`bash test/fixture-scanner-docker.sh`, then run the standalone worker
with `--docker` after the fixture path. Use a non-root account with access
to the local Docker daemon. The web service uses the same
`ISAGENTREADY_EXTERNAL_FIXTURE_WORKER=1` setting described above.

The host worker claims jobs, checks each fixture fingerprint and stages
only the matching bytes in a temporary read-only input mount. The
container receives no database configuration and returns a bounded JSON
report through a separate output mount. A container failure fails the
scan. The host worker needs Docker access and can use either the local broker or direct PostgreSQL access. This mode
covers static local fixtures. Browser sandboxing and live-URL egress
controls require separate verification.

Run `ISAGENTREADY_TEST_DOCKER_CAPTURE=1 bash test/postgres-docker.sh` with
the scanner image built to exercise the API-to-container flow used in CI.

Cancel a queued or running fixture scan with `DELETE /v1/scans/{id}`.
The response is 200 with state `cancelled`, including repeated cancellation.
A completed or failed job returns 409 and a missing ID returns 404.
Cancellation invalidates the active lease so any in-flight capture cannot
publish a report. It does not interrupt a capture already in progress.

## Public gateway and capacity boundaries

Use an edge API gateway to route requests and apply admission policies.
Keep the number of deployed processes small until traffic measurements
justify separating them. Separate resource budgets and failure domains by
workload from the start.

| Public operation | Dependency and capacity policy |
| --- | --- |
| Submit a website | Validate the target and owner scope, check tenant and site limits, then enqueue. Return a job ID quickly. Apply per-client rate limits and a global queue cap so bursts are rejected predictably. |
| Check scan status | Read job state only. Use polling backoff and reserve database capacity for reads. A failed worker should leave jobs visible and retries bounded. |
| Open a free report preview | Read a stored report and project an allowlisted summary and a few findings. No scan or model invocation is needed. Keep private reports behind a scoped access check. |
| Unlock an existing report | Verify payment evidence on the server and record a report entitlement idempotently. The full report handler checks ownership and entitlement on every read, including export. A browser redirect or client flag never grants access. Unlocking uses the saved report and does not rerun the scan. |
| Request a specific optional feature | Route the request to that feature's handler or bounded queue. Reuse stored evidence when compatible. Give expensive features separate concurrency, time and retry budgets so they cannot consume baseline scan capacity. |
| Refresh the model | Use the offline trainer and approved datasets. This work sits outside the live request and scan worker paths. |

The readiness methodology stays the same for free and unlocked views.
Product and billing events need separate recovery paths. If an optional
feature or billing is unavailable, the saved preview and baseline job
status can still be served. Use independent egress, deadlines and request
budgets for scan workers. Compartmentalize browser, database, billing and
training credentials. Heavy compute should be scaled based on queue age,
per-target concurrency and measured service time. Start with bounded
PostgreSQL jobs and add capacity or split pools when queue wait, read
latency or database saturation measures justify it. Before general
availability, test agreed traffic targets, sustained peak, overload, and
dependency recovery while observing latency, queue age, rejects, errors,
and per-scan cost. No live traffic capacity is claimed from local tests.

The current local fixture slice caps queued and running jobs together
(default 100, configurable via `ISAGENTREADY_MAX_PENDING_SCANS`). New
submissions above capacity return 503 with `Retry-After`; accepted
idempotency keys remain replayable. Local
`GET /v1/reports/{id}/preview` returns only the fixed report projection.
It uses the existing local access boundary. Public gateway deployment,
tenant-scoped preview access, paid entitlements, payment integration,
separate feature workers and production load validation remain pending.
Any payment action requires explicit owner approval.

The local PostgreSQL service now gives submission transactions a dedicated
two-connection pool. Report and status queries, cancellation and worker
bookkeeping use the separate four-connection pool. A local server admits
at most eight concurrent submission requests, including those waiting to
read the fixture or acquire a database connection. Excess submissions
receive 503 with `Retry-After`. Together with the shared queue cap this
bounds local admission work. Both pools still share one database, and
production traffic limits and database capacity require load testing.
