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
production access and production migrations remain proposed work.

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
together. A stale lease cannot complete a job. The default processor runs
inside the loopback service. The service can also expose a private Unix
socket for separate same-host fixture workers. Authenticated tenancy,
cross-host workers and live URL scans remain pending.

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

The standalone Compose job runs one controlled static fixture with no
external network interfaces, no database credentials, read-only fixture
input and a separate output mount.

For a queued fixture scan on a Linux Docker host, run the PostgreSQL-backed
loopback service with `ISAGENTREADY_BROKER_SOCKET` set. The broker keeps
database access in the service and exposes only claim and finish operations
over a socket with mode 0600 in an owner-only directory. Use the service
and Docker commands from separate terminals with the same `worker_dir`.

```bash
worker_dir=$(mktemp -d)
cp test/fixtures/regression-baseline.html "$worker_dir/fixture.html"
ISAGENTREADY_BROKER_SOCKET="$worker_dir/worker.sock" \
  node src/serve-fixture.js "$worker_dir/fixture.html" reports
```

Submit fixture scans to the printed loopback address. Build the worker
image and start it in continuous mode to process queued and future jobs.

```bash
docker build -f Dockerfile.fixture-scanner -t isagentready-fixture-scanner:local .
docker run --rm --stop-timeout 15 --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 256m --cpus 1 --pids-limit 64 \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$worker_dir,dst=/worker,readonly" \
  isagentready-fixture-scanner:local \
  /app/src/run-brokered-fixture.js /worker/worker.sock /worker/fixture.html --watch
```

With `--watch`, one process holds at most one active job and polls every
500 ms when idle. After a broker error, retries start at 500 ms and back
off to at most eight seconds. Logs report failure and recovery transitions
without including report contents. SIGINT and SIGTERM interrupt idle or
retry waits and let a claim already in progress finish within its lease.
Stop the worker before stopping the broker to allow active results to be
saved. Omit `--watch` to process one claim and exit with one JSON outcome.

The operator controls the number of workers. The local socket is a
capability for trusted same-host workers with a fixed regular fixture file.
Each broker accepts one claim and up to two finish requests in flight.
Excess requests receive 503. A worker can retry the same finish twice
after a busy response. Each retry uses the original lease and result.
Cross-host scheduling, production browser isolation, live URL egress and
production load validation remain pending.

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
It uses the configured local access boundary. Public gateway deployment,
customer sign-in and payment-backed entitlements,
separate feature workers and production load validation remain pending.
Any payment action requires explicit owner approval.

Each local PostgreSQL service can open up to eight connections across
three pools. Scan submission uses two connections, worker claims and
completions use two, and report and status access and cancellation use
four. A local server admits at most eight concurrent submission requests,
including those waiting to read the fixture or acquire a connection.
Excess submissions receive 503 with `Retry-After`. All three pools share
one database. Plan connection capacity for all service instances and
measure production traffic limits with load testing.

### Local report access grants

Set `ISAGENTREADY_REQUIRE_REPORT_ENTITLEMENT=1` on the PostgreSQL-backed
fixture service to exercise the report access policy. In this mode,
`GET /reports/{id}` shows a preview until the report has a stored grant.
The JSON preview remains available through `GET /v1/reports/{id}/preview`.
Full REST responses and downloads return 403 for locked reports.
Comparisons require a grant for both reports. The service uses the same
saved assessment and findings before and after a grant.

From a trusted local shell configured with the same
`ISAGENTREADY_DATABASE_URL`, run
`node src/grant-fixture-report.js <report-id>` to open the full report.
Repeated grants for the same report are safe. PostgreSQL links grants to
saved report IDs and the full read checks the grant in the same query.
The backup and restore drill verifies the grant records alongside reports
and jobs. This is a single-operator mode. Grants are currently per report,
and account ownership, tenant isolation and purchase verification remain
production requirements. Default loopback mode retains its existing
operator access for unscoped reports.

### Local workspace REST access

Set `ISAGENTREADY_WORKSPACE_TOKENS` on the PostgreSQL fixture service to
a JSON object mapping stable workspace IDs to distinct, randomly generated
bearer tokens. IDs use 1 to 64 lowercase letters, digits, hyphens and
underscores and start with a letter or digit. Tokens use the same URL-safe
format as the existing operator token. Keep all credentials out of Git.

In workspace mode, a workspace token authenticates scan submission, scan
status, cancellation, report previews and full report reads. The workspace
comes from the authenticated token. Idempotency keys are unique within a
workspace and admission enforces both workspace and global queue capacity.
Scans and reports owned by other workspaces return 404. The worker preserves
ownership when it saves a report. Full report access requires both ownership
and a stored grant. The optional operator token remains separate and can
access only the queue monitoring route in this mode.

Workspace mode serves the REST API only. The loopback browser routes,
including downloads and comparisons, remain available in default mode for
unscoped records. Schema upgrades keep existing records in that original
scope. Update every service instance against a shared database before
enabling workspaces. Pre-upgrade binaries do not filter reads by workspace.
This mode exercises tenant boundaries with operator-managed tokens. Customer
sign-in and managed token rotation remain production work.

Each workspace can have up to 10 queued or running scans by default. Set
`ISAGENTREADY_MAX_PENDING_PER_WORKSPACE` to a positive integer to tune the
limit. Use the same workload limits on all API instances sharing a database.
The global cap also applies, so setting a workspace cap below it leaves room
for other workspaces when one reaches its limit. A new submission at its
workspace cap returns `429 workspace-queue-full` with `Retry-After: 5`.
The global admission cap still returns `503 scan-queue-full`. If both limits
apply, the workspace response takes precedence. An accepted idempotency key
can be replayed at either queue limit. Terminal jobs free queue capacity.
This limit covers active jobs. Request rates and plan-based usage limits
require separate enforcement.

### Local queue monitoring

In PostgreSQL mode, `GET /v1/ops/queue` requires the configured
`ISAGENTREADY_API_TOKEN` as `Authorization: Bearer <token>`. The response
is a non-cacheable aggregate snapshot without job IDs or report contents.
The route is disabled when a token or durable queue is absent.

| Field | Meaning |
| --- | --- |
| `queue.queued` and `queue.running` | Shared database counts by active state. Running includes leases that have expired and still await recovery. |
| `queue.expiredLeases` | Running jobs with a lease deadline at or before the database snapshot time. |
| `queue.oldestQueuedAgeSeconds` | Whole seconds since the oldest queued job was submitted, or `null` when no job is queued. |
| `queue.capacity` | The configured limit for queued and running jobs combined. |
| `broker.claim` and `broker.finish` | Local in-flight count, limit and cumulative capacity rejections since the broker started. `broker` is `null` in in-process worker mode. |

The service accepts one metrics read at a time. Concurrent requests get
503 with `Retry-After: 1`. The database supplies the queue snapshot and
the current process supplies the broker counters. In a multi-instance
setup, collect broker counters per instance and avoid summing the shared
queue counts. History, alerting and production traffic validation remain
separate work.

### Reproducible overload test

Run `bash test/postgres-docker.sh` to exercise the load test alongside the
other automated checks. To rerun just this scenario, point
`ISAGENTREADY_TEST_DATABASE_URL` at a disposable local PostgreSQL instance
with a role that can create a database, then run
`node --test test/fixture-load.test.js`. The case creates and removes its
own test database. Both API instances bind to IPv4 loopback and share a
queue capped at 12. The workload uses the repository's static fixture.

The test pauses its in-process fixture worker, then issues 96 submissions
and 48 reads across the two API instances. It verifies 12 distinct
admissions, 84 retryable rejections, successful status and preview reads,
and an idempotent replay routed to the other instance. It restarts the
worker, verifies a persisted report for every admitted job, and confirms
that a new scan can complete after recovery.

The test prints p50, p95 and maximum elapsed milliseconds for accepted
and rejected submissions, preview reads, status reads and drain time.
Drain time starts when processing resumes and includes the status-poll
interval. These measurements describe a finite loopback burst with an
in-process worker. The separate Docker integration covers the isolated
worker. Production gateway, multi-host and sustained load measurements
still require a representative environment.

### Agency report access

The single-operator browser workflow offers standalone HTML reports,
remediation worklists, agent repair handoffs, and before-and-after
verification exports. When report entitlements are enabled, each
full report export checks its report grant. Comparison and verification
exports require grants for both reports. Workspace-token mode continues
to expose the workspace-scoped REST API. The bundled browser sample
uses synthetic fixtures and does not read saved reports.

Workspace integrations can request `GET /v1/reports/{id}/repair` for the
versioned handoff and `GET /v1/reports/{id}/verification?rescan={id}`
for the outcome against a selected rescan. Analytics and agent clients
use the same workspace bearer token as normal report reads. The
verification endpoint requires distinct IDs and full access to both
reports. A locked report yields 403 with its preview URL. Reports
owned by another workspace yield 404. Supply a rescan of the same page.

### Workspace scan request rate

Each workspace can make 60 authenticated, well-formed scan POST
requests per one-minute window by default. Set
`ISAGENTREADY_MAX_SCAN_REQUESTS_PER_MINUTE` to a positive integer
and use the same value on all API instances. PostgreSQL tracks a
shared window per workspace. The rate check runs before fixture
I/O and queue admission.

Replays consume request capacity while retaining their original job
ID when accepted. At the request limit the API returns HTTP 429
with `workspace-scan-rate-limited` and a conservative 60-second
`Retry-After`. Status and report reads use their existing paths.
The pending-job limits still apply separately.

### Workspace monthly scan quotas

Set `ISAGENTREADY_WORKSPACE_MONTHLY_SCAN_LIMITS` to a JSON object mapping
workspace IDs to positive integer limits. For example,
`{"example-workspace":100}` allows 100 new scan jobs per UTC calendar
month for that workspace. Use the same configuration across API
instances. Unlisted workspaces have no monthly quota.

The PostgreSQL admission transaction counts new jobs once. Cancellation,
failure and worker retries do not refund or add usage. An accepted
idempotency key still identifies its original job. The separate request
rate limit still applies to replays. Exhaustion returns HTTP 429 with
`workspace-monthly-scan-quota` and the UTC `resetsAt` timestamp. Status
and report reads remain available.

This configuration is operator managed. It can carry limits assigned
to plans once billing is integrated.

Use `GET /v1/usage` with a workspace bearer token to read the current
workspace's monthly usage. The response contains `used`, `limit`,
`remaining`, `startsAt` and `resetsAt`. The period uses UTC calendar
month boundaries. Workspaces with no configured quota return null
for `limit` and `remaining`. The API derives workspace identity from
the bearer token.

Use `GET /v1/scans` with a workspace bearer token to recover recent job
IDs. The API returns up to 20 scans in newest-first order, with their
creation times, states, and full-report URLs for completed scans.
Following a report URL still requires the existing access grant. When
more scans are available, pass the returned `nextCursor` as
`GET /v1/scans?before={nextCursor}`. A cursor from another workspace
produces an empty page, matching the response for an unknown cursor.

## Product architecture review — website and repository assessments

An agency workspace should contain client projects. Each project can have website targets and repository targets. A report belongs to a specific target and assessment run. The agency workflow is to select a client, assess a target, inspect evidence, hand off a repair and compare a compatible rescan. Choose applicable journeys per target (for example booking for a clinic or pricing for a store). Display untested journeys as untested.

| Boundary | Current implementation | Next acceptance criterion |
| --- | --- | --- |
| Workspace and client | Workspace credentials, owned fixture jobs, private reports and usage controls exist. Client projects and interactive sign-in are proposed. | Two clients can use the same target URL with separate history and grants. Cross-workspace list, read, export and retry tests pass. |
| Acquisition | Fixture jobs are durable. GitHub inventory lookup runs synchronously in the local UI. Imports supply evidence from outside the scanner. | Submit a repository assessment through a workspace job. Bind the revision and source to the result, honor cancellation and retries, and surface provider throttling as retryable. |
| Reporting | Website runs produce versioned structured reports. Repository observations and external scores have distinct meanings. | HTML and machine-readable exports consume the same recorded observations. Compare only matching target, measurement method, version and scope. Retain imported provenance. |
| Browser journeys | Controlled replay covers selected tasks. Public capture has its own isolation gate. | On authorized staging, confirm a goal against an independent expected outcome. Record incomplete steps and provider errors before offering an overall journey verdict. |
| Operations | Queue admission, restore checks and local benchmarks exist. | Exercise concurrent tenants and worker restarts. Measure queue delay, run duration, provider errors and cost per completed journey by assessment type. Validate deletion across retained artifacts and exports. |

Keep one web/API application with PostgreSQL as the system of record. Scale worker pools independently for metadata, static documents and authorized browser work as measured demand requires. Place credentials and target ownership checks at the workspace boundary. Restrict evidence access with the report grant. Training permission is a separate purpose-specific decision. Roll out the first durable repository run behind the existing workspace authentication before adding further assessment types. Historical website records retain their existing report and score versions.
