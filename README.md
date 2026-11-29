# IsAgentReady

IsAgentReady helps website owners and agencies find issues in a page’s HTML, hand repair tasks to a developer or coding agent, and verify the fixes on a rescan. It is being built by S8N as a website-readiness benchmark and repair workflow.

**Current scope.** This repository runs a local scanner for controlled HTML fixtures and operator-selected files. You can try the full scan-to-repair workflow locally. Public URL scanning, browser-rendered assessments, scheduled monitoring, customer sign-in, and live billing are planned.

## For website owners and agencies

| Step | What you get |
| --- | --- |
| **Scan** | A provisional static assessment with coverage, failed checks, and the evidence behind them. |
| **Understand** | A browser report with filterable findings, expandable evidence, and plain-language explanations. |
| **Hand off** | A printable HTML report for clients, a text or CSV worklist for developers, and versioned JSON for a coding agent. Items include evidence, a suggested fix, and an acceptance check. |
| **Verify** | A before-and-after view that separates verified fixes, regressions, persistent failures, and changes in which rules apply. The comparison and verification data can be downloaded. |

Give the repair handoff to an agent you have authorized to work on your website. It describes a reviewable change and an acceptance check. After reviewing the patch, scan the same page again and compare the results. The assessment covers six checks on static HTML, including language, title, description, canonical markup, JSON-LD syntax, and the main landmark. A passing result substantiates that check within the captured document. Agent task success, search ranking, and visibility in AI answers require separate evidence.

## Try it locally

Use **Node.js 24** and npm. The default walkthrough uses local files for report storage. Docker is needed for the PostgreSQL and container checks below.

```bash
npm ci --ignore-scripts
report_dir=$(mktemp -d)
node src/serve-fixture.js test/fixtures/regression-negative.html "$report_dir"
```

Open the loopback address printed by the command. Choose **Explore a sample report** to inspect the built-in example and its verification results, or select **Scan fixture** to generate a saved report. Keep the same report directory across restarts to retain its history.

These commands capture and compare two local HTML files.

```bash
scan_dir=$(mktemp -d)
node src/inspect-file.js test/fixtures/regression-negative.html "$scan_dir/before.json"
node src/inspect-file.js test/fixtures/regression-baseline.html "$scan_dir/after.json"
node src/compare-reports.js --html "$scan_dir/before.json" "$scan_dir/after.json" > "$scan_dir/comparison.html"
```

Open the generated comparison in a browser. The table lists other command-line workflows.

| Task | Command |
| --- | --- |
| Scan 2–20 local pages and group repeated issues | `node src/inspect-site-files.js site.json index.html services.html` |
| Compare page-set snapshots with matching document names | `node src/compare-site-files.js before-site.json after-site.json` |
| Verify a downloaded repair handoff against a rescan of the same page | `node src/verify-repair.js repair.json before-report.json rescan-report.json` |
| Reopen a saved single-page report | `node src/view-report.js report.json > report.html` |

## Architecture and scan flow

The browser and REST interface run in a Node.js service bound to IPv4 loopback. In file mode it captures the configured fixture and saves JSON locally. PostgreSQL mode adds durable scan jobs, workspace-scoped access and report grants. It can use a local in-process worker or an isolated container worker connected through a Unix socket.

```mermaid
flowchart LR
    Client["Browser or workspace API client"] --> Service["Loopback scan service"]
    Service -->|"File mode"| Local["Static capture and local report files"]
    Service -->|"PostgreSQL mode"| PG["Jobs, reports and access grants"]
    Service <-->|"Claim and finish"| Broker["Private Unix-socket broker"]
    Broker <-->|"Active lease and bounded result"| Worker["Network-disabled fixture worker"]
    Worker --> Fixture["Read-only HTML fixture"]
    Local --> Report["Report, worklist and repair handoff"]
    PG --> Report
    Report --> Verify["Compare with a rescan"]
```

1. **Admit and queue.** Workspace tokens identify the caller. Idempotency keys let clients retrieve an accepted job safely. The request-rate limit, active-job limits and optional monthly quota apply separately.
2. **Capture and assess.** The worker runs versioned checks on the fixture. The score and coverage come from the observed static evidence. Access grants apply to report delivery.
3. **Store and deliver.** PostgreSQL records completion and the report together when the worker holds the current lease. Workspace ownership and any required report grants are checked before full reports and exports are served.
4. **Compare and verify.** Matching rule versions distinguish improvements and regressions from changed rules or applicability. New repair handoffs carry a digest of the original report. A rescan must be of the same page.

### Workspace API and limits

Workspace mode serves the REST API with operator-managed bearer tokens. The local browser and file-based demo run in single-operator mode. See the [architecture and operator setup](docs/PRODUCTION_ARCHITECTURE.md) for PostgreSQL, the isolated worker, environment variables, and credential setup.

| Action | Endpoint |
| --- | --- |
| Submit the configured fixture with an `Idempotency-Key` | `POST /v1/scans` |
| Browse workspace scans, 20 per page | `GET /v1/scans` or `GET /v1/scans?before={nextCursor}` |
| Poll or cancel an active scan | `GET /v1/scans/{id}` or `DELETE /v1/scans/{id}` |
| View a preview or a granted full report | `GET /v1/reports/{id}/preview` or `GET /v1/reports/{id}` |
| Read the agent repair handoff | `GET /v1/reports/{id}/repair` |
| Read the current workspace’s monthly scan usage | `GET /v1/usage` |
| Verify against a second report | `GET /v1/reports/{id}/verification?rescan={id}` |

Default limits are **100 active jobs globally**, **10 active jobs per workspace**, and **60 scan submissions per minute per workspace**. Monthly UTC quotas can be configured per workspace. Monthly quotas count new jobs. The request-rate limit also counts idempotent replays. Full workspace report access requires ownership and a grant. Verification requires access to both reports. Pricing and subscriptions remain separate product work.

## Repository guide

| Area | Where to start |
| --- | --- |
| Product and roadmap | [Product and UX](docs/PRODUCT_SPEC.md) · [Roadmap](docs/ROADMAP.md) · [Implementation status](docs/IMPLEMENTATION_STATUS.md) |
| Service, data, and isolation | [Architecture](docs/ARCHITECTURE.md) · [Production architecture](docs/PRODUCTION_ARCHITECTURE.md) · [Security requirements](docs/SECURITY.md) |
| Capture, evidence, and scoring | [Sentinel scanner](docs/SENTINEL_ENGINE.md) · [ARI methodology](docs/ARI_STANDARD.md) · [Scanner source](src/static-evidence.js) |
| Report and repair workflow | [Report renderer](src/render-report.js) · [Worklists and handoffs](src/report-worklist.js) · [Repair verifier](src/repair-verification.js) |
| Benchmarks and experiments | [Benchmark design](docs/BENCHMARKING.md) · [Controlled cases](benchmark/) · [Model lifecycle](docs/MODEL_LIFECYCLE.md) |
| Development and CI | [Contributor instructions](AGENTS.md) · [Tests and fixtures](test/) · [CI workflow](.github/workflows/ci.yml) |

## Validate a change

```bash
npm test
npm run --silent benchmark
bash test/fixture-scanner-docker.sh
bash test/postgres-docker.sh
bash test/trainer-docker.sh
```

`npm test` runs the Node suite and skips PostgreSQL-dependent cases when no test database is configured. The PostgreSQL script starts a disposable database, runs the coverage gates, and verifies restoration of scan jobs, reports, and access grants. CI also checks the saved positive and negative fixture baselines.

Public URL scanning and browser-rendered capture require the [security release gates](docs/SECURITY.md), including independent egress controls and verified browser sandboxing. See the [implementation log](docs/IMPLEMENTATION_STATUS.md) for the latest verified milestones and known limitations.

### Replay a pricing retrieval task
Run `node src/inspect-pricing-journey.js benchmark/pricing-journey.json journey.json`, then `node src/view-report.js journey.json > journey.html`. Open the HTML to inspect the journey. Supply your own capture using the example's entry path, path-to-HTML map and independently confirmed price and currency. The reader follows one uniquely labeled pricing link in the captured site and checks page text and JSON-LD separately. It reports navigation steps and documents read. This English-label profile replays supplied pages offline and does not execute JavaScript.

### Inspect a real journey’s external dependencies
Export a HAR from a browser recording of one authorized staging journey in a clean tab. Run `node src/inspect-external-requests.js https://store.example journey.har dependencies.html`. The local tool accepts up to 16 MiB and reports other HTTP origins, request counts, redirects, HTTP errors, missing statuses and maximum recorded request times. The HTML export omits paths, query strings, credentials, headers and bodies. Keep the original HAR private. Captures can include unrelated background traffic. Record separate journeys to narrow attribution.

## License status

IsAgentReady is currently unlicensed. The owner has reserved the decision to grant a project license for a later release. Third-party dependencies retain their own licenses.

### Repository readiness

Select **Assess a repository** in the local scanner. Enter a public GitHub repository URL to review six file-presence signals at one revision, or paste a Git tree inventory for offline use. To inspect a full external assessment, select **Ambient Code AgentReady JSON** and paste a version 1.0.0 report. The displayed external score comes from that report.

### Authorized multi-site outcome import

An operator with separate training permission for each website can run `node src/import-site-outcomes.js reviewed-sites.json dataset.json`, then `node src/train-remediation.js dataset.json candidate.json`. Keep inputs and artifacts outside the public checkout. Provide a top-level `sites` array. Each site needs a pseudonymous `id`, a shared `templateGroup` for related sites, a `split` of train or holdout, `trainingAuthorized: true`, a private permission record identifier in `permissionRecord`, and an `outcomes` array. Each reviewed outcome supplies id, ruleId, ruleVersion and a boolean improved. Operators must verify permission records and measured outcomes before import.
