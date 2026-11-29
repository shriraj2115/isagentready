# Implementation status

The local scanner, reports and controlled benchmarks are implemented. The owner identifies the repository as public. Visibility references in dated entries describe the repository at the time. Public deployment, public URL scanning and live billing remain gated.

## Contents

- [Scanner foundation](#2026-11-25--scanner-foundation)
- [HTTP transport](#http-transport-foundation)
- [Workspace scan queue limits](#workspace-scan-queue-limits)
- [Node runtime and baseline](#node-runtime-and-baseline)
- [License decision](#license-decision)

## 2026-11-25 — Scanner foundation

GitHub confirmed private visibility. The remote was empty at clone time, and GitHub made the first pushed branch, `review/scanner-foundation`, the default. No S8N service inventory or hosting configuration was available in the repository.

Implemented a bounded offline HTML evidence collector with two versioned presence checks and a DNS-hostname URL normalizer. Node's test runner and a pinned parse5 dependency keep this slice small. No document values are emitted as evidence. These checks perform no language-tag or title-quality validation and produce no ARI score.

`npm test` passed all seven tests on Node 24.22.3. `npm audit --audit-level=high` reported zero vulnerabilities at implementation time.

### Architecture validation and open requirements

- [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html) defines crawler policy and states that robots rules are not access authorization. Define scanner identity and behavior for unavailable policies, redirects and protected sites before wiring up fetch.
- [Playwright network documentation](https://playwright.dev/docs/network) identifies service workers as a reason requests can be missing from routing interception. Browser isolation needs independent egress controls and worker-level negative tests before enablement.
- URL normalization is preliminary. The fetch boundary still requires validation of all DNS results, connection pinning, redirect revalidation and total time, byte and request budgets. Evidence also needs document-decoding rules and acquisition provenance.
- Reserve browser, persistence, report UI and scoring for later gated slices. Define report access and deletion, comparable reference scope, ambiguous applicability and the coverage threshold before producing scores. Hosting isolation and S8N service capacity remain unverified.

## HTTP transport foundation

Implemented a GET-only HTML worker primitive with address classification, all-answer DNS validation, pinned connections, affirmative crawler policy per hop, same-origin redirects and time, header and body limits. Its DNS and transport tests use controlled mocks. `npm test` passed 12 tests and the dependency audit reported zero vulnerabilities.

Public operation still requires a production crawler policy, isolated egress and socket-level integration tests. No public scan entry point calls this primitive.

## Offline evidence report

Run `node src/inspect-file.js test/fixtures/static-page.html` after installing dependencies. The command emits a versioned JSON report from bounded UTF-8 input and exits unsuccessfully on oversized or invalid data. The report carries offline scope and rule-level evidence. `npm test` passed all 14 tests, including process-level tests of the command.

## Socket-level static report verification

Added a shared report builder and exercised it with a controlled loopback HTTP server over a real pinned socket. The test verifies Host preservation, report scope and findings, body limits and cancellation of a stalled response. The local file command uses the same UTF-8 decoding and report construction. All 15 tests passed. Public and browser scanning remain gated on independent egress isolation and crawler policy.

## Local report storage and viewer

After installing dependencies, save the controlled fixture's report with
`node src/inspect-file.js test/fixtures/static-page.html report.json`. The
destination must be new. Reports are created with owner-only permissions on
POSIX and published using an atomic hard link on a supporting filesystem.

Generate a standalone browser-readable report with
`node src/view-report.js report.json > report.html` and open the HTML locally.
The viewer escapes finding fields and uses no scripts or external resources.
The offline JSON stdout interface remains available without an output argument.

`npm test` passed all 16 tests, including save/reopen, overwrite protection,
malformed JSON rejection and escaping. This slice uses local files. Database-backed
reports, access control, and the authorized URL-to-report service remain pending.

## Controlled HTTP-to-report workflow

Run `node src/scan-controlled-fixture.js test/fixtures/static-page.html report.json`
with a new report destination, then `node src/view-report.js report.json > report.html`.
The command serves only the supplied HTML on an ephemeral IPv4 loopback socket,
acquires it through the bounded HTTP reader, and saves the resulting report with
explicit fixture provenance. It accepts a file path and creates the destination
internally. The viewer identifies fixture-derived evidence.

All 17 tests passed, including the command-to-report workflow with one passing
and one failing rule. User-supplied URL acquisition, independent worker egress
isolation, browser capture and an ARI score remain outside this slice.

## Component verification and transport efficiency

The HTTP reader now rejects oversized declared bodies immediately after headers
while retaining the streaming byte limit for chunked responses. The real-socket
fixture covers both cases, including a server that sends only oversized headers.

Targeted tests cover report scope and provenance, strict UTF-8 decoding, bounded
file reads, concurrent report saves, cleanup and POSIX file permissions.
`node --test test/report-file.test.js test/static-report.test.js test/http-socket.test.js`
passed all 4 targeted tests. The full `npm test` suite passed all 20 tests.

## Crawler policy component

The per-scan policy uses the same crawler identity as HTTP transport and shares
one robots.txt load across same-origin URL checks. A 404 or 410 permits scanning
under robots policy alone. Other non-200 responses, oversized input and invalid
UTF-8 decline. This conservative response policy declines redirects. The
worker must supply a bounded, egress-controlled loader. Neither a network
loader nor an arbitrary-URL entry point is enabled by this change.

All 4 crawler-policy tests and all 24 full-suite tests passed.
Dependency audit reported zero vulnerabilities.

## Pinned robots acquisition

The worker function now loads robots.txt through the same address validation and
pinned socket transport as page acquisition. Both share the scan deadline.
Policy responses accept bounded identity-encoded text/plain bodies, and robots
redirects are declined. The integration test uses mocked DNS and HTTPS to verify
that no request reaches a redirect target excluded by robots.txt. Existing
loopback socket tests continue to verify streaming limits and cancellation.

All 10 targeted policy/transport tests and 25 full-suite tests passed. The worker
function has no public entry point. Independent worker egress isolation remains
a release requirement.

## Worker acquisition and report boundary

Added an internal worker function that checks crawler policy, acquires one
bounded document, and builds a static evidence report. It stores the final
origin only, omitting URL paths and query values. Node's MIME parser rejects
explicit non-UTF-8 charsets at the worker boundary. When the header specifies no
charset, strict UTF-8 decoding applies. HTML encoding sniffing is pending.

Four worker tests cover acquisition sequence, provenance minimization, encoding
and cancellation using mocked DNS and HTTPS. All 29 full-suite tests passed.
Public exposure continues to require independently verified egress controls.

## Static page metadata rules

Added versioned checks for a nonempty, unique meta description and canonical
link declaration, inspecting the parsed document head once. Duplicate metadata
is reported explicitly. A missing optional canonical link is marked not
applicable. Findings retain locators and observations only. The canonical check
measures declaration presence and uniqueness. Target validity and availability
remain unevaluated. All 6 static evidence tests and 31 full-suite tests passed.

## End-to-end regression and permutation coverage

The metadata matrix covers 144 combinations of language, title, description
and canonical states across six head declaration orders (864 fixture cases).
The command-level tests run controlled HTTP acquisition through report storage
and HTML generation and assert that pass, fail, not-applicable and evidence
details remain visible. The viewer also rejects malformed finding fields and
unknown report versions and scopes.

`node --test --experimental-test-coverage` passed 33 tests and reported
96.94% line and 91.81% branch coverage across the current source tree.
This covers the implemented scanner and report workflow. The worker's
external acquisition still uses mocked DNS and HTTPS in tests. Network
isolation, browser capture, scoring and the commercial workflows require
their own integration and end-to-end verification as they are implemented.

## HTTP transport regression coverage

Added controlled tests for same-origin redirect loops, refusal to resolve a
cross-origin redirect target, and early rejection of compressed and non-HTML
responses on a real loopback socket. Nine targeted tests and all 35 full-suite
tests passed. Node's coverage runner reported 97.65% line and 94.15% branch
coverage overall, with 100% line and 96.92% branch coverage in the HTTP
transport. Redirect and DNS behavior use mocks. Socket-level representation
tests use an actual local server. Independent egress verification is pending.

## Repeatable scanner checks

Added `npm run test:coverage` with project-wide floors of 95% line and 90%
branch coverage, chosen below the current baseline. GitHub Actions runs the
same check on push and pull requests using Node 24 and the npm lockfile.
The workflow uses pinned actions and read-only repository permissions.
A clean `npm ci --ignore-scripts` and the coverage command passed locally
with 35 tests, 97.65% line coverage and 94.15% branch coverage.

## Report finding summary

The HTML viewer derives pass, fail and not-applicable counts from its
validated findings. Reports with unknown statuses are rejected so the displayed
totals reconcile. The controlled HTTP-to-report test verifies the actual HTML
summary. Five targeted tests and all 35 full-suite tests passed. The coverage
gate measured 97.69% line and 94.15% branch coverage. These are finding counts.
The Agent Readiness Index remains pending.

## Machine-readable finding counts

Version 1 JSON reports now include an additive version 1 summary with pass,
fail and not-applicable counts. Both report generation and HTML rendering
use the same counting function. The viewer derives counts from findings so
older reports without a summary still render. Eight targeted tests and all
36 full-suite tests passed, with 97.78% line and 94.86% branch coverage.

## JSON-LD syntax evidence

The static scanner checks HTML JSON-LD script blocks in the document head and
body for valid JSON with an object or array at the top level. Reports retain
only the finding and observation. An absent declaration is not applicable.
The scanner does not expand contexts or validate JSON-LD semantics. Unit tests
cover valid, malformed, scalar, empty and template content. The controlled
HTTP workflow verifies that malformed JSON reaches the saved report and viewer.
All 37 tests passed with 97.90% line and 95.36% branch coverage.

## Local report comparison

Run `node src/compare-reports.js before.json after.json` with two offline reports
or two controlled HTTP fixture reports from comparable captures selected by
the operator. The command identifies regressions, improvements, applicability
changes and changed, added or removed rule versions. A rule-version change
takes precedence over a result change. Worker URL reports retain only the
origin, so comparison declines them until a page identity can be established
without retaining URL tokens. The command does not compare readiness scores.

Tests run both scan commands through file persistence and comparison, including
unchanged results and incompatible reports. All 39 tests and the coverage gate
passed locally.

## Controlled remediation verification

A controlled page with five failing static checks is scanned over HTTP and
saved. After the fixture is repaired and rescanned, comparison verifies all
five improvements and all five regressions with the report order reversed.
The HTML viewer confirms the repaired report's counts. This verifies scanner
findings on a controlled fixture. Agent task outcomes remain unevaluated.

All 3 comparison tests and all 40 full-suite tests passed, with 97.78% line
and 95.83% branch coverage.

## Finding evidence comparison

Saved report comparisons now identify an evidence change when the same rule
version and status carry different observations. Older reports without an
observation remain comparable. The end-to-end test verifies a meta description
changing from blank to duplicated while its status stays failed.

All 41 tests passed, with 97.81% line coverage and 95.89% branch coverage.

## HTML comparison reports

Use `node src/compare-reports.js --html before.json after.json > comparison.html`
for a standalone view of saved report changes. The default JSON output remains
available. Both HTML views share the same escaping and restrictive policy.
Tests cover all change types, escaped input and the empty result. All 42
tests and the coverage gate passed locally.

## Report regression gate

Run `node src/compare-reports.js --fail-on-regression before.json after.json`
to fail automation on a pass-to-fail change for the same rule version. Exit
status is 2 for detected regressions, 1 for invalid input, and 0 for a valid
comparison without regressions. JSON or optional HTML output remains available
when the gate fails. The gate is available to CI callers using controlled or
offline reports. All six comparison tests and 43 full-suite tests passed,
with 98.33% line and 96.28% branch coverage.

## Fixture baseline in CI

GitHub Actions now scans a checked-in HTML fixture and compares its findings
against the checked-in expected report. All five rules pass in the baseline.
A pass-to-fail change at the same rule version fails the workflow. Rule
version changes appear in the comparison for review. The fixture comparison
and the full 43-test coverage gate passed locally.

## Strict baseline comparison

CI uses `--fail-on-change` against the controlled fixture baseline. Any
reported difference exits with status 2, including added, removed or revised
rules. For intentionally changed rules or evidence, regenerate the expected
report and review its diff in the same commit. The existing regression-only
flag retains its exit behavior. All 44 tests passed locally with 98.34% line
and 96.28% branch coverage.

## Main content declarations

Added a static check for one main element or explicit main role. It ignores
template content and subtrees hidden by HTML hidden or aria-hidden markup.
This checks declarations from parsed HTML. Computed CSS, role conflict
resolution and the rendered accessibility tree remain outside its scope.
The repaired fixture now verifies six improvements end to end, and the
strict CI baseline includes the new rule. All 45 tests passed locally,
with 98.39% line and 96.58% branch coverage.

## Provisional static foundation assessment

JSON and HTML reports now include a versioned, deterministic score for the
six-rule static foundation only. All rules have equal weight. Pass contributes
one point and fail contributes zero. An explicit not-applicable result excludes
only optional canonical and JSON-LD checks. Missing, incompatible, ambiguous
or unevaluated applicable evidence withholds the score. The current threshold
is 100% applicable coverage. This is provisional and uncalibrated. It measures
neither agent tasks nor rendered behavior. Older reports still render. All 46
tests passed, with 98.51% line and 96.80% branch coverage.

## Local scan-to-report service

Run `node src/serve-fixture.js test/fixtures/regression-baseline.html reports`
and open the printed loopback address. Submit the fixture scan form and keep
the resulting report path. Starting the process again with the same directory
makes that path available under the newly printed address. Reports are stored
as owner-only JSON files on POSIX. This service assumes a trusted local
operator and filesystem. It binds to IPv4 loopback, checks the Host header and
requires a same-origin POST. The target is the operator-configured HTML
fixture. Public URL input, authentication and production persistence are
separate roadmap requirements.

The process-level test verifies the form endpoint, cross-origin rejection,
real controlled HTTP acquisition, stored report, HTTP redirect, rendered score
and report retrieval after restart. The scoring matrix covers all 729
combinations of pass, fail and not-applicable across the six fixed rules.
The 48-test coverage gate passed. Network namespace creation with unshare
was unavailable in this environment. Independent worker egress isolation and
rendered browser capture remain unverified.

The approximate 30% checkpoint refers to the implemented static acquisition
and reporting foundation plus local report service and provisional assessment.
It is a milestone estimate. The roadmap does not define weighted completion
percentages, and this checkpoint does not establish production readiness.

## Local report history

The local scanner home page links to the 20 most recently saved report files.
It displays their file modification times in UTC, lists the newest first, and
filters out unrelated filenames. It reads history from disk, so links remain
available when the scanner restarts with the same report directory. This is
local filesystem history for a trusted operator. The process test verifies
the empty state, saving and reopening, restart, ordering and the 20-item cap.
All 48 tests and the coverage gate passed locally.

## Compare from local history

The local scanner home page offers Before and After selectors when two or
more reports are available. The comparison route loads only valid report IDs
and uses the same rule comparison as the CLI. Operators choose comparable
captures. The HTTP integration test scans a fixture twice with a title change,
restarts the service, renders the regression, and checks invalid and missing
report IDs. All 48 tests and the coverage gate passed locally.

## Download local reports

Saved report pages link to a JSON attachment. The service uses the same
bounded report reader and validated ID for display and export. A process
test verifies the download after restart, its filename and private cache
policy, equality with the stored report, and rejection of unrelated files.
All 48 tests and the coverage gate passed locally.

## Local report integrity

Reports saved by the local service include a versioned SHA-256 checksum of
their JSON payload. The service verifies it before display, comparison or
download. The command-line viewer and comparison verify it when present.
Older reports and standalone CLI scans without the field remain readable.
Whitespace-only reformatting preserves the checksum. Reordering JSON keys
can change it. This unsigned checksum detects accidental changes and does not
provide publisher authentication or protection from intentional replacement.

All 49 tests passed, including a persisted-report corruption test covering
display, comparison and download. Coverage was 98.57% line and 96.60% branch.

## Controlled task benchmark

Run `node src/run-contact-task.js test/fixtures/contact-task.html /support/contact`
to evaluate the deterministic static contact-link baseline against a known
destination. It reports success, mismatch, missing or ambiguous, ignores
HTML-hidden and template candidates, and never navigates. It assumes an
English label and a synthetic origin and does not reproduce computed browser
visibility or an accessibility tree. The task is separate from the readiness
score. All 52 tests and the coverage gate passed locally.

## Controlled contact benchmark suite

Run `node src/run-contact-suite.js` to evaluate ten checked-in cases and emit
a versioned JSON result. GitHub Actions runs it on every push and pull request.
It checks agreement with expected static-baseline outcomes, including hidden,
script-only, external, duplicate and ambiguous candidates. The mismatch count
is a regression measure for this fixture set. It does not estimate performance
on real sites or contribute to the readiness score. All ten labels matched
and all 53 tests passed locally.

## Controlled privacy policy discovery

`node src/run-privacy-suite.js` evaluates six labeled fixtures for privacy
policy link discovery. It shares the static traversal and suite format with
the contact benchmark, with its own labels and expected destination.
GitHub Actions runs both suites. All six privacy outcomes matched and all 54
tests passed locally. The benchmark exercises controlled static discovery
only and has no effect on the readiness score.

## Paired task evidence

`node src/run-discovery-pairs.js` evaluates six before/after synthetic
pairs with the same static task and expected destination across each pair.
The suite records the two outcomes and classifies improvements, regressions,
unchanged outcomes and changed failures. GitHub Actions checks the labels.
All six pairs matched and all 55 tests passed locally. This is evidence for
the controlled fixtures and static baseline only. Broader CARE validation
and agent-task reliability measurement remain pending.

## Controlled price and currency discovery

`node src/run-price-suite.js` runs six labeled fixtures on a narrow JSON-LD
reference profile. It reads direct Product/Offer declarations, compares
normalized decimal amounts paired with uppercase currency codes, and reports
conflicting valid values as ambiguous. It does not interpret expanded JSON-LD,
query remote contexts, or compare against displayed prices. The task runs in
CI independently from readiness scoring. All six labels matched and all 57
tests passed locally.

## Price discovery in JSON-LD containers

The price benchmark now inspects Product declarations inside JSON-LD arrays
and nested array-valued graph containers. Traversal is iterative. Distinct
price/currency pairs cause an ambiguous result, including across script
blocks, and equivalent duplicates still collapse. References and remote
context expansion remain outside this narrow reference profile. All 58 tests
passed locally.

## Static text and structured price profiles

`node src/run-price-profiles.js` evaluates six controlled pages with both
reference profiles. The text profile recognizes an entire body text node of
the form USD 49.00 and excludes hidden markup and inert content. It does not
infer CSS visibility, merge text split by elements, or interpret localized
price formats. Each profile is checked against the same fixture ground truth
and produces its own outcome. All six pairs and all 59 tests passed locally.
The profile suite is configured in CI and does not affect readiness scoring.

## Price agreement independent of ground truth

Price profile suite version 2 reports agreement independently from each
profile's expected-answer outcome. Agreement requires one normalized
price/currency pair from each profile. Missing or ambiguous evidence is
inconclusive. Both profiles now share one parsed HTML document per fixture.
The suite includes both-wrong cases with matching and different values.
All eight fixtures and all 59 tests passed locally.

## Paired price profile outcomes

Price profile suite version 3 compares six labeled before-and-after pairs
under the same ground truth. It distinguishes improvements and regressions
in the number of successful profiles, newly agreeing profiles without a
correctness gain, other outcome changes and unchanged results. The suite
reuses previously evaluated fixtures and runs in the existing CI step.
All six pairs and all 59 tests passed locally. This verifies controlled
outcome classification and does not establish performance on live sites.

## Unified controlled benchmark run

`npm run --silent benchmark` runs the five controlled suites and emits one
versioned JSON report with each suite's details. Exit status 2 indicates a
fixture mismatch and exit status 1 an execution error, which takes precedence.
The same command runs in GitHub Actions. Each suite has a time and output
limit. All five suites and 61 tests passed locally. The aggregate includes
controlled fixture results only.

## Benchmark report validation

The aggregate runner verifies nonempty result arrays, unique row IDs,
boolean match fields, applicable totals, paired results and agreement between
recounted mismatches, declared mismatches and child exit status. Invalid
reports are execution errors. Controlled subprocess tests cover incomplete,
duplicate and inconsistent output. All five suites and 61 tests passed
locally, including the coverage gate.

## Benchmark input fingerprints

Each AgentBench suite emits an input SHA-256 fingerprint derived from its
ordered fixtures, expected outcomes and task ground truth. The aggregate
report preserves it and checks its format. Whitespace around JSON keys and
values does not affect the fingerprint, but case order, property order and
fixture content can. The fingerprint identifies inputs and does not attest
to the verifier version or authenticate the run. All five suites and 62
tests passed locally.

## Compare saved benchmark runs

Run `node src/compare-benchmarks.js before.json after.json` on saved output
from `npm run --silent benchmark`. The command identifies added or removed
suites, version and input changes, and unavailable results. For suites with
matching versions and fingerprints it reports the IDs of changed cases and
pairs. Matching fingerprints establish fixture comparability, not run
authenticity. The command is informational and returns success for a valid
comparison. All 63 tests and the coverage gate passed locally.

## Positive and negative scanner baselines

CI now checks a fixture with six passing rules and one with six failing
rules. The negative fixture exercises missing language, a blank title,
duplicate descriptions, a blank canonical link, malformed JSON-LD and a
hidden main landmark. Expected observations and a zero score were verified
against the fixture. CI compares both findings and full deterministic report
output, including score and coverage. A local title mutation verified that
the strict gate catches an unexpected pass. Both baselines and all 63 tests
passed locally.

## Conflicting assessment evidence

The static scoring gate now treats duplicate evidence for a known rule as
unevaluated, including when the duplicates carry different versions. Coverage
and score withholding are independent of finding order. Tests exercise
required and optional rules and verify that the HTML viewer withholds a
previously stored score when mixed-version evidence is present. All 65 tests
and the coverage gate passed locally.

## Offline model development loop

Implemented deterministic remediation training, grouped holdout evaluation
and shadow inference against saved scanner reports. The end-to-end test
checks reproducibility, site/template group separation, unsupported rules
and the scanner report integration. All 66 tests passed locally with 97.68%
line and 91.44% branch coverage. Real training data, scheduled retraining and
production model promotion remain pending.

## Remediation evaluation v2

Training now compares the candidate against a smoothed global success
rate learned from the training split only. Candidate and baseline are
compared on the same covered rows and across the complete holdout, using
the baseline probability for abstentions in the latter calculation.
The metrics are offline evaluation diagnostics. They do not change
shadow inference or readiness scores. All 67 tests passed locally.

## Verify suggested fixes

HTML reports pair each failed version 1 static finding with a verification
step. The guidance calls out checks that still require human or rendered
verification, including whether canonical destinations are correct and
whether a main landmark is exposed in a browser. Unknown rule versions
retain their recorded remediation text. All 68 tests passed locally.

## Machine-readable fix verification

Failed static findings now carry an additive verification string in JSON.
The HTML viewer uses that stored guidance and escapes its contents. It can
still derive known version 1 guidance for older reports. The negative
baseline records the new field and both deterministic CI fixtures matched
locally. All 68 tests passed, including a saved-report test for older reports
and escaping of supplied guidance.

## Explain a withheld static score

Incomplete assessments now expose stable per-rule reasons for missing,
duplicate, unsupported-version or unevaluated evidence. The HTML viewer
shows those reasons under the withheld score. The two complete-report
baselines still match exactly. All 69 tests passed locally, including the
mixed-evidence diagnostic and a saved-report rendering test.

## Offline remediation candidate review

Added a policy-driven review command for authorized-data provenance,
holdout size, prediction coverage and whole-holdout Brier gain. Invalid
or contradictory artifacts fail separately from candidates held under the
policy. The workflow leaves candidate artifacts and deployment state
unchanged. All 70 tests and the coverage gate passed locally.

## Reproduce a candidate during review

The optional dataset argument rebuilds the candidate with the same code
used by training. Review rejects changes to the dataset, model parameters
or evaluation metrics when the rebuilt artifact differs. Existing
two-argument reviews explicitly report unchecked reproduction. All 70
tests passed locally, including synthetic candidate reproduction and
rejection after changing metrics or dataset labels.

## Independent remediation holdout

Added an offline evaluator that reproduces a candidate and scores it on a
separate holdout, rejecting reused development groups or row IDs. All 70
tests passed locally, including independent evaluation and overlap rejection.
The tested holdout was synthetic. Authorized real-site holdouts remain pending.

## Refreshed remediation datasets

Added an offline snapshot refresh command that appends reviewed training
rows, preserves development holdout membership, and records both input
fingerprints. End-to-end testing confirms a fresh label changes the next
candidate's learned probability and rejects duplicate labels and holdout
leakage. All 71 tests passed locally. This is an operator-run workflow and
was tested with synthetic fixture labels.

## Offline Docker training

Packaged the trainer, dataset refresh and review commands in a pinned Node
image with an allowlisted build context. Compose runs the training job as a
non-root user by default, with network disabled, read-only input and
filesystem, and a separate output mount. The Docker smoke test passed
locally and confirmed identical native/container output, loopback only,
and rejected writes to the input and application directories. The test
is included in CI. PostgreSQL integration and production scheduling remain
pending.

## PostgreSQL report storage and REST boundaries

The local fixture scanner can use a real PostgreSQL report store while
keeping the original filesystem mode. The Docker integration verified
saving, listing and exporting a report after reopening the service and
database connection, including checksum verification. The full database
test run passed all 72 tests with 97.42% line and 92.05% branch coverage.
The architecture document defines the proposed product REST contract,
durable job workflow and storage and training boundaries. Public REST,
auth, job broker and live URL scanning remain pending.

## Production alignment review and database recovery

Verified the private repository, controlled scanner/report baseline, five
AgentBench suites, offline Docker trainer and PostgreSQL integration. The
dependency audit returned zero known vulnerabilities at review time. The
build still uses controlled fixtures and offline training. Public live-URL
scanning, authenticated REST jobs, independently verified scanner isolation,
real-site model validation and production backup/restore are open.

Fixed unhandled idle PostgreSQL pool errors. The pool can discard a closed
idle connection and reconnect on the next report operation. A real database
test terminates an idle connection and verifies that listing still succeeds.
All 73 tests passed with PostgreSQL, with 97.43% line and 92.06% branch coverage.

## Read-only report REST endpoint

The local service exposes `GET /v1/reports/{id}` with versioned JSON,
checksum verification and no-store caching. Tests verify PostgreSQL
readback, invalid and missing IDs, method handling and a generic error for
a corrupted filesystem report. All 73 tests passed with PostgreSQL,
at 97.46% line and 92.02% branch coverage. The endpoint is local-only.
Authenticated scan submission and job status remain pending.

## Durable local scan jobs

The PostgreSQL fixture service accepts idempotent REST submissions and
returns durable job status and a report URL on completion. The job
processor checks the original fixture fingerprint, claims with a lease,
and writes successful reports atomically with completion. The real
database tests verify concurrent replay, restart recovery, exclusive
leases, stale completion rejection and retry exhaustion. All 75 tests
passed with 97.39% line and 92.08% branch coverage. Jobs are limited to
the configured local fixture. A separated worker broker remains pending.

## PostgreSQL backup restoration

The Docker integration check now dumps the temporary PostgreSQL database,
restores it into a fresh database, and compares every persisted report and
scan-job row. The check passed with all 75 tests. This verifies logical
restoration of synthetic database records. Production backup scheduling,
off-host retention and recovery timing are still pending.

## Local API authentication

The local service can require a configured bearer token on versioned REST
routes. The PostgreSQL integration verifies unauthorized, incorrect and
authorized requests, same-key replays and conflict after fixture changes.
The token guards the local API and is not tenant authorization. All 75
tests and the backup restoration drill passed.

## Scan status in the local browser

In PostgreSQL mode, the browser scan form submits a durable job and opens
a status page with refresh, success and failure guidance. A completed job
links to its report. File mode retains the existing direct scan flow.
Tests exercise the browser endpoint to report flow against PostgreSQL and
verify a malformed fixture shows failure guidance without a report URL.
All 75 tests and the database restore drill passed.

## Isolated Docker fixture scans

A separate fixture scanner image and Compose job run one static capture
with no external networking, read-only input and no database credentials.
The build context excludes documentation and model research. The local
container smoke test verified non-root execution, loopback-only interfaces,
read-only input, and no finding differences against native capture. The
initial Docker registry access for npm was unavailable in this environment,
so the image uses the scanner dependencies from the host's lockfile install.
CI runs the smoke check. The production live worker still needs a broker
and independently enforced outbound policy.

## Durable scan cancellation

The local authenticated REST flow can cancel queued and running fixture
scans. Repeated cancellation is idempotent. A cancelled job loses its lease,
so a worker already processing the fixture cannot commit a report. The
processor may finish its in-flight capture. Existing database state
constraints are upgraded without dropping jobs.

The configured Docker test image exceeded workspace disk capacity. All 76
tests and the restore drill passed using a temporary PostgreSQL 17 Alpine
image override. The repository keeps its original Docker image pin.

## Cancel scans from the local status page

Queued and running fixture scans now offer a same-origin cancellation form.
It uses the durable cancellation operation and redirects to the resulting
status, including if the scan finished before the cancellation arrived.
The integration test verifies form visibility, origin rejection, invalid IDs
and the cancelled state. All 76 tests and the restore drill passed locally
using the temporary PostgreSQL 17 Alpine image override.

## Recent fixture scan history

In PostgreSQL mode, the home page now lists the 20 most recent scan jobs
with their status, submission time and status-page link. The query uses a
history index and sorts newest first. The integration test confirms that
completed and cancelled jobs appear after reopening the service. All 76
tests and the restore drill passed locally with PostgreSQL 17 Alpine.

## Queue admission and report previews

The local fixture API and browser form now share a PostgreSQL queue cap.
Admission is serialized across service instances. Existing idempotency
keys can be replayed at capacity. New work returns 503 and Retry-After.
A 16-request test against two service instances verified that exactly
three jobs were admitted with a limit of three, status remained available,
and cancelling a job restored capacity.

The local report API now provides an allowlisted preview with summary,
scoped assessment and up to two example fixes from the stored report.
The preview has no dependency on scanner execution or model inference.
All 77 tests and the PostgreSQL restore drill passed locally using
PostgreSQL 17 Alpine. Hosted CI was skipped while billing was unverified.
The production architecture records the gateway and feature budgets,
server-side entitlements and production load validation still pending.

## Keep reads responsive during stalled admissions

Separated the PostgreSQL submission pool from report, status and worker
queries, and bounded in-flight submissions per local API instance. A
real PostgreSQL test holds the queue admission lock, occupies both
submission connections, and verifies that the ninth request receives
503 while report preview and job status still return 200. The other
eight submissions complete after the lock is released.

All 78 tests and the restore drill passed locally using PostgreSQL 17
Alpine. Hosted CI was skipped while billing remained unverified.

## Separate fixture worker on a private socket

The PostgreSQL-backed fixture service can broker work to a separate
process over an owner-only Unix socket. The worker leases one queued scan,
checks the fixture fingerprint and submits a bounded result. The service
validates the result and uses the existing atomic completion check to
publish a report only while the lease is active.

The component test checks socket permissions, request validation and
stale lease rejection. The end-to-end test starts the loopback service,
submits a scan through REST and completes it in a read-only Docker worker
with networking disabled and no database credentials. It also checks the
saved score, an empty queue, a fixture changed after submission and socket
removal on graceful service shutdown.

All 80 tests passed with PostgreSQL 17 Alpine, with 96.99% line coverage
and 91.46% branch coverage. The report and job restore drill passed.
Hosted CI was skipped while billing remained unverified. The local broker
supports trusted same-host fixture workers. Continuous scheduling,
cross-host workers and live URL egress still need implementation and
validation.

## Continuous isolated fixture processing

The Docker worker can now keep consuming queued fixture jobs with
`--watch`. Each worker processes one job at a time, polls every half second
when idle and backs off to at most eight seconds after broker failures.
SIGINT and SIGTERM stop new claims and let an active claim finish. The
existing one-shot worker remains available for manual runs.

The component test verifies retry delays, recovery, idle polling and
shutdown while a report result is in flight. The REST and PostgreSQL
integration test uses one network-disabled Docker worker to produce three
distinct reports, including a job submitted after the initial queue drains.
It checks that the container shuts down cleanly and that each report can
be retrieved independently.

All 81 tests passed locally with PostgreSQL 17 Alpine. Line coverage was
96.80% and branch coverage was 90.87%. The report and job restore drill
passed. The standalone Docker smoke test confirmed scanner isolation and
found no report differences from the native run. Hosted CI was skipped
while billing remained unverified. The
operator chooses the number of same-host workers. Cross-host scheduling,
live URL egress and production load validation remain pending.

## Reserve database capacity for worker bookkeeping

Worker claims and completions now use a dedicated two-connection
PostgreSQL pool. This brings the per-instance maximum to eight connections
across the worker, submission and report pools. The fixture broker admits
one claim and two finish requests concurrently. It returns 503 at capacity,
and the worker can retry a busy finish twice without redoing the scan.

Component tests verified independent broker limits, capacity recovery and
retries with the original lease and report. A PostgreSQL test blocked both
worker connections while report preview and scan status still returned 200.
After the lock cleared, concurrent finish attempts saved one report.

All 84 tests passed locally with PostgreSQL 17 Alpine, including the
isolated Docker worker integration. Line coverage was 96.82% and branch
coverage was 90.82%. The database restore drill passed. Hosted CI was
skipped while billing remained unverified. Production load limits and
shared database capacity remain to be measured.

## Protected queue and broker monitoring

The local PostgreSQL service now offers `GET /v1/ops/queue` to operators
with a configured REST token. It reports queued and running jobs, expired
leases, oldest queued age and configured capacity. External worker mode
also reports current broker activity and cumulative capacity rejections.
Each instance permits one concurrent metrics query and returns a generic
503 when a second query arrives or collection fails.

Component tests cover authentication, disabled modes, busy and failed
reads, and broker counters before and after saturation. Real PostgreSQL
verified that the aggregate excludes terminal jobs and derives waiting age
and lease expiry from database time. The isolated Docker integration also
reads the endpoint through the running service.

All 86 tests and the database restore drill passed locally using
PostgreSQL 17 Alpine. Line coverage was 96.80% and branch coverage was
90.99%. Hosted CI was skipped while billing remained unverified. Metrics
history, alerting and production load validation remain pending.

## Repeatable local overload test

The PostgreSQL suite now runs a fixed workload against two loopback API
instances and one in-process fixture worker. With the worker paused and a
queue cap of 12, 96 submissions produced exactly 12 admissions and 84
retryable 503 responses. All 24 report preview reads and all 24 scan
status reads returned 200 during the burst. Replaying an admitted request
through the other instance returned the same scan. After the worker
resumed, all 12 accepted jobs produced readable reports, the queue emptied,
and a new submission completed.

The recorded PostgreSQL 17 Alpine run measured p95 of 280.2 ms for
admission, 281.4 ms for rejection, 249.6 ms for previews and 245.1 ms for
status. The backlog finished within 2.48 seconds after processing resumed,
including status polling. The test provisions and removes its own database
so concurrent database tests do not share admission locks with the load test.

All 87 tests passed locally, including the isolated Docker worker
integration and PostgreSQL report and job restore drill. The timing sample
is for a local, finite burst using the in-process fixture worker. Sustained
traffic and production gateway performance remain to be measured. Hosted
CI was skipped while billing remained unverified.

## Report preview and full report access

The local PostgreSQL service supports an opt-in entitlement policy for
saved reports. A locked report renders a browser preview and keeps its
JSON preview available under the existing REST access rules. Full REST
responses and JSON downloads require a stored per-report grant, and a
comparison requires grants for both reports. The full read checks access
in the same database query that reads the report. A trusted local shell
can grant access idempotently using the report ID.

The PostgreSQL integration verified escaped preview content, blocked full
responses and downloads, forged entitlement header rejection, comparison
with both grants, concurrent repeated grants, and access after service
restart. The backup and restore drill also compared entitlement rows.

All 89 tests passed locally with PostgreSQL 17 Alpine. Coverage was
96.74% of lines and 90.90% of branches. Hosted CI was skipped while billing
remained unverified. The entitlement policy currently uses the local
single-operator model. Account-based permissions and payment verification
remain pending.

## Workspace ownership for the fixture REST API

The PostgreSQL fixture service can now authenticate separate workspaces
with operator-managed bearer tokens. Scan submission, status, cancellation
and report queries use the workspace derived from the credential. Two
workspaces can reuse an idempotency key independently. Worker completion
copies ownership from the leased job when it saves the report. Full access
requires both ownership and a stored grant. The operator credential remains
separate for queue metrics, and workspace mode serves REST only.

The real PostgreSQL tests verified independent submissions and retries,
cross-workspace denial even after a grant, owner cancellation, operator
separation and report ownership after brokered execution. The upgrade test
migrated old job and report rows into the unscoped operator view and
verified that the scoped API does not inherit those records.

All 91 tests passed locally with PostgreSQL 17 Alpine, including the
isolated Docker worker and the database restore drill. Coverage was 96.83%
of lines and 91.23% of branches. Hosted CI was skipped while billing
remained unverified. Customer sign-in, managed token lifecycle,
per-workspace quotas and purchase verification remain pending.

## Integration with the agency workflow

The merged workflow uses the scanner foundation’s Unix-socket broker, workspace
ownership and report access controls. The older loopback HTTP broker was
superseded. The following entries record earlier milestones and validation.

## Separate local fixture worker

The loopback service can queue scans for a standalone fixture worker using
the same durable leases and checksum-verified reports. The web service
keeps its embedded worker by default. In separate-worker mode the process
test verifies that a submission stays queued before the worker starts,
that the worker completes it and the API serves the report, and that the
worker exits cleanly on SIGTERM.

`bash test/postgres-docker.sh` passed all 79 tests on the pinned PostgreSQL
image and verified backup and restore. Coverage passed the CI thresholds.
The standalone worker uses PostgreSQL directly. The broker and independent
egress controls remain pending. Chromium's sandbox failed to initialize in
the development environment, so browser-rendered capture remains disabled.

## Queue-backed isolated fixture capture

The standalone local worker supports `--docker` to capture queued
fixtures in the existing non-root, network-disabled scanner container.
The host worker checks the fixture fingerprint before staging the input,
limits capture time, reads back a bounded report, and finishes the job
using its existing lease. The capture container runs without database
configuration. The host worker retains direct PostgreSQL and Docker
access. See the production architecture for local startup instructions.

The isolated scanner smoke test passed. The pinned PostgreSQL suite
passed all 79 tests with native capture and with Docker capture, and
backup and restore passed in both runs. CI builds and verifies the image
before exercising the API-to-container flow.

## Recover from failed local fixture captures

The scan status page now points operators to the scanner image and
Docker daemon when troubleshooting capture failures. The process test
queues an invalid UTF-8 fixture, checks that the API returns
`fixture-scan-failed` with no report, and then verifies that the same
worker successfully processes a valid submission. All 79 tests and
PostgreSQL backup and restore passed in native and Docker capture modes.

## Keep fixture jobs moving during expired lease cleanup

The worker skips locked expired leases when marking jobs that exhausted
their claims. Another queued job can proceed, and a later poll finalizes
the expired job after its row lock is released. The PostgreSQL regression
test reproduced a statement timeout before the change and verified both
outcomes after the fix. All 79 tests and backup and restore passed with
Docker fixture capture enabled.

## Local fixture job broker

The loopback service can authenticate a standalone worker with a separate
broker token. The worker can claim a fixture and submit a bounded report
or failure result without a database URL. PostgreSQL still enforces lease
ownership and commits completion and report storage together.

Tests cover unauthorized requests, invalid and oversized completions, stale
leases, and checksum verification. The process test runs without database
credentials in the worker and checks failure recovery and report delivery.
All 80 tests, coverage gates, and PostgreSQL backup and restore passed
with native and Docker fixture capture. Production worker authentication
and public scanning remain separate milestones.

## Show a report summary on completed scans

The completed local scan page now shows the provisional static score,
coverage, finding counts, and up to two suggested fixes. The page keeps
its status and full report link if preview data is unavailable. The test
verifies that finding text is escaped and that an invalid report leaves
the status page usable. All 81 tests and PostgreSQL backup and restore
passed with Docker fixture capture enabled.

## Compare a completed scan with the previous report

Completed PostgreSQL-backed scans now link directly to a comparison
against the preceding saved report. The comparison follows the report
history order, with the earlier result as the baseline. A scan with no
earlier report displays only the full report link.

The integration test verified the first scan has no comparison link,
then scanned a changed fixture, followed the second scan's comparison
link, and confirmed that it showed regressions. All 81 tests and
PostgreSQL backup and restore passed with Docker fixture capture enabled.

## Compare static assessments and export remediation work

The browser comparison and CLI HTML comparison show each report's
recalculated provisional score and coverage. A score is withheld when
required evidence is incomplete. Reports without assessment metadata
remain comparable. The JSON comparison contract is unchanged.

Saved local reports also offer a plain-text remediation worklist.
Each failed check includes its rule version, evidence location, observed
result, suggested fix, and acceptance check. The export identifies the
single-document static scope and provides an empty state for clean reports.
The local service test verifies both downloads and the report link.
All 82 tests and PostgreSQL backup and restore passed with Docker fixture
capture enabled.

## Summarize remediation results for clients

The HTML comparison now counts verified fixes, regressions, persistent
failures, and changes to rule versions or applicability. It verifies a
fix only when a failing check passes on the same rule version. Unchanged
failures are counted even when the comparison has no detailed changes.
The summary covers static HTML checks. All 82 tests and PostgreSQL
backup and restore passed with Docker fixture capture enabled.

## Download a client comparison as standalone HTML

The browser comparison offers a standalone HTML download with both
report IDs, the verification summary, static assessments and detailed
findings. The file includes its styles and can be opened offline. The
local service test follows the download link and verifies attachment
headers, report references and the absence of linked resources. All 82
tests and PostgreSQL backup and restore passed with Docker capture.

## Download a standalone scan report

Each saved scan now offers an HTML download with its report ID, static
assessment, findings, evidence and verification guidance. It uses the
same report content and escaping as the browser view and opens offline
without links to the local service. The local service test verifies the
download and its contents. All 82 tests and PostgreSQL backup and restore
passed with Docker fixture capture enabled.

## Explain why a failed check matters

The report and downloadable remediation worklist now explain why each
supported static finding matters. Each explanation is tied to the same
versioned rule guidance used for verification. These explanations
describe the purpose of the underlying HTML feature. The scanner
continues to report observed static evidence. All 82 tests and
PostgreSQL backup and restore passed with Docker fixture capture.

## Order the remediation worklist by applicability

The worklist presents essential page checks first, followed by checks
for features present on the page. Failed checks from other rule versions
or rule sets appear in a separate section. This ordering uses the static
assessment's applicability rules and leaves scoring unchanged. All 83
tests and PostgreSQL backup and restore passed with Docker fixture capture.

## Export remediation work as CSV

The report offers a CSV worklist alongside the plain-text download.
Each row carries its report ID, page scope, worklist group, evidence,
suggested fix and acceptance check. The exporter quotes fields and
neutralizes formula-like cell values. Tests cover download headers,
group ordering, quoted and multiline text, formula-like text, and
clean reports. All 84 tests and PostgreSQL backup and restore passed
with Docker fixture capture.

## Export an agent repair handoff

Saved reports now offer a versioned JSON handoff with the target scope,
rule and version, observed evidence, suggested change and acceptance
check for each failed rule. It describes an owner-authorized workflow
that proposes a reviewable change and requires approval before
publishing. The browser test downloads the handoff and confirms that
its tasks map to passing results at the same rule version in a second
controlled fixture capture. An external coding agent did not perform
those repairs. All 84 tests and PostgreSQL backup and restore passed
with Docker fixture capture.

## Verify repair handoffs against a rescan

Run `node src/verify-repair.js repair.json before-report.json rescan-report.json`
from the checkout. The command verifies that the assigned tasks match
distinct failed rules in the original report. It reports each task as
verified, failing or unverified and lists pass-to-fail regressions. A
missing, revised or newly inapplicable rule stays unverified. The
operator supplies reports for the same target.

Exit status 0 indicates no unresolved assigned tasks or detected
regressions. Status 2 indicates unresolved tasks or a regression.
Status 1 indicates invalid input. All 85 tests and PostgreSQL backup
and restore passed with Docker fixture capture enabled.

## Bind repair handoffs to the original report

New repair downloads use schema version 2 and include a SHA-256 digest
of the original saved report's JSON content. The verifier rejects a
different baseline even when it contains the same failed rules.
Version 1 handoffs remain readable and report that baseline matching
used failed rules only. The digest binds the supplied baseline content.
The operator still supplies a rescan for the same page. All 85 tests
and PostgreSQL backup and restore passed with Docker capture enabled.

## Download repair verification from the comparison page

The browser comparison offers a JSON verification attachment for the
two selected reports. It uses the same verifier as the CLI, derives
tasks from the selected baseline, and identifies both reports. The
browser test verifies a repair and a regression by comparing the same
pair in both directions. All 85 tests and PostgreSQL backup and restore
passed with Docker fixture capture.

## Client-facing comparison layout

The comparison now leads with verification results and a before-and-after
assessment, then presents the detailed findings. The standalone HTML
uses the same responsive layout, embedded styles and print rules.
All 85 tests and PostgreSQL backup and restore passed with Docker capture.

## Interactive local scanner and report interface

The local scanner, scan status, readiness report, and comparison now
share responsive typography, panels and form controls. Findings can be
filtered by status and expanded to show evidence. Comparison findings
can be filtered by change type when multiple types are present. HTML
downloads retain the native controls and embedded styles.

Chromium verified the report filter, evidence toggle and download menu
at 1280 px and 390 px without horizontal overflow. All 85 tests and
PostgreSQL backup and restore passed with Docker fixture capture.

## Explore a sample report and copy selected results

The scanner home page links to a read-only sample built from the two
controlled regression fixtures. Visitors can inspect the baseline,
open the agent repair handoff, and see the six verified static fixes.
The sample creates no history entries.

Readiness and comparison reports offer separate copy controls for the
summary, evidence, repair brief, verification outcomes and scores.
Standalone HTML carries the same controls. The browser test used a
test clipboard to verify the copied payload and exercised manually
selectable text when clipboard writes were blocked. All 85 tests and
PostgreSQL backup and restore passed with Docker fixture capture.

## Refine report clipboard feedback

Copy controls now transition from the action label to a checkmark and
confirmation inside the same button, then reset automatically. The
button keeps its width and keyboard focus. Reduced-motion settings
remove transitions, and the manual copy fallback remains selectable.
Chromium verified the states, reset, reduced motion and fallback with
a test clipboard. All 85 tests and PostgreSQL backup and restore passed
with Docker fixture capture.

## Scan a local set of HTML pages

Run `node src/inspect-site-files.js site.json index.html services.html`
with two to twenty operator-selected files. The command uses the
existing per-document static scanner and groups failed rules by rule
ID and version, with each affected document and its evidence. The
grouping shows repeated findings. A shared template cause requires
additional evidence. The command creates a single output after all
pages succeed and keeps any existing output file.

The sample run scanned three checked-in documents and found four rule
groups that affected two pages each. All 86 tests and PostgreSQL backup
and restore passed with Docker fixture capture. Live crawling and
rendered capture remain gated separately.

## Compare two local page-set scans

Run `node src/compare-site-files.js before.json after.json` with snapshots
from the local multi-page scanner. Use stable input names across runs.
The comparison matches exact document labels, lists added and removed
documents, and records per-page improvements and regressions. With
`--fail-on-regression`, it still emits the JSON and exits with status 2
if a matched page has a pass-to-fail change. Added or removed documents
are listed separately from matched-page changes.

The test scanned two versions of a local page set and verified matched
changes, added and removed pages, duplicate rejection, and exit status.
All 87 tests and PostgreSQL backup and restore passed with Docker capture.

## Verify the combined agency and scanner workflows

The integrated branch uses the foundation's Unix-socket worker
broker and workspace-scoped PostgreSQL store. The agency downloads
use the same access grants as full reports. Tests verified that an
ungranted report cannot be exported and that both grants are required
for a comparison or verification download.

All 98 tests and the PostgreSQL restore drill passed. The isolated
fixture scanner, offline Docker trainer, five controlled benchmark
suites, and both static report baselines also passed.

## Retrieve repair handoffs through the workspace API

Workspace clients can retrieve a versioned repair handoff and verify
it against a selected rescan over REST. The API applies workspace
ownership and full report grants to the baseline and rescan. The
integration test exercises missing credentials, cross-workspace access,
locked reports and successful verification with both grants. All 98
tests, coverage gates and PostgreSQL backup and restore passed.

## Workspace scan queue limits

Each workspace now has a configurable active-job cap, defaulting to ten
queued or running fixture scans. The shared PostgreSQL admission transaction
enforces both queue limits across API instances. Workspace saturation
returns 429 and shared admission saturation returns 503. Both responses
include a retry hint. Accepted idempotency keys remain replayable at either
queue limit, and terminal jobs free slots.

The two-instance test admitted exactly two of eight concurrent requests
from one workspace with a workspace cap of two and global cap of three.
A second workspace used the remaining slot. Tests verified retries at
capacity, running jobs counting toward the cap, and admission resuming
after failure or cancellation.

All 92 tests passed locally with PostgreSQL 17 Alpine, including the
isolated Docker worker and database restore drill. Coverage was 96.94% of
lines and 91.36% of branches. Hosted CI was skipped while billing remained
unverified. Request-rate controls and plan-based usage budgets remain
pending.

## Limit workspace scan request rates

The workspace API now defaults to 60 authenticated scan submissions
per minute per workspace. PostgreSQL shares the window across service
instances. The rate limit counts valid replays, returns a separate 429
error with a retry hint, and leaves existing queued jobs and their
idempotency keys intact. The two-instance test verified a shared limit,
separate capacity for another workspace, continued status access, and
recovery after the window expires. All 100 tests and PostgreSQL backup
and restore passed.

## Enforce monthly workspace scan quotas

Operators can configure positive per-workspace limits for new jobs
per UTC calendar month. The existing PostgreSQL admission transaction
enforces the limit across API instances. Idempotent replays retain the
original job, and cancelled jobs still count. The concurrency test
verified a single admission at the limit, workspace isolation, HTTP
429 with the reset timestamp, and admission in a new period. All
101 tests and PostgreSQL backup and restore passed.

## Expose current monthly workspace usage

The workspace API exposes used scans, configured limit, remaining
capacity and UTC period boundaries at `GET /v1/usage`. Reads use the
same month bounds as quota admission and are scoped by the bearer
token. Tests verified required authentication, read-only behavior,
workspace-specific counts, unlimited workspaces and month rollover.
All 101 tests and PostgreSQL backup and restore passed.

## Recover recent workspace scans

Workspace clients can list their 20 most recent scans with timestamps,
states and report URLs for completed scans. The API selects the
workspace from its bearer token. Tests verified ordering, status
details, token requirements and cross-workspace isolation. All 101
tests and PostgreSQL backup and restore passed.

## Browse older workspace scans

Workspace history now returns up to 20 scans per page and a cursor
when more results are available. The cursor is resolved inside the
authenticated workspace. Tests covered same-timestamp ordering across
page boundaries, malformed cursors and cursors from another workspace.
All 101 tests and PostgreSQL backup and restore passed.

### Scanner workspace interface
Updated the local fixture scanner, report history and sample comparison entry point with a responsive workspace layout. Reports and repair comparisons share the revised screen typography and header treatment. Offline exports retain embedded styles. Chromium rendered the scanner at 1360 and 390 pixels and both sample report views at 1360 pixels. The default test run passed 85 tests, with 16 environment-dependent skips.

### Machine-readable alternate representations
New single-document reports count head-declared RSS/Atom, JSON/JSON-LD, Markdown and language alternatives. HTML and JSON exports expose the observations without storing link destinations. Declarations are optional, unscored and unverified at the destination. Older reports omit the section. Local test run passed 86 tests with 16 environment-dependent skips.

### Captured pricing navigation and retrieval
Added an offline task replay from a supplied entry page to one uniquely labeled pricing destination. Reports show navigation cost in documents and steps and evaluate two extraction profiles against an independent expected answer. The example recovered the expected price from text and detected a conflicting structured offer. Live/browser traversal and broad agent validation remain pending. Default suite passed 88 tests with 16 environment-dependent skips. Verified JSON generation and HTML export with the example capture.

### Browser interaction benchmark and agency report
The sample report includes a separate offline Chromium demo order replay. Run python3 benchmark/run-order-dialog.py with Playwright and Chromium installed. It verifies keyboard dialog entry and dismissal, focus restoration, validation recovery, cart selection, review total and a simulated confirmation. Customer-specific interactive tests, backend effects, booking and lead workflows are unverified. Added a report summary and expandable journey coverage. Checked layout at 390 and 1360 pixels and expanded the shopping journey in Chromium. Default suite passed 88 tests and skipped 16 environment-dependent tests.

### External dependency evidence from browser recordings
A local CLI reads a supplied HAR and exports an origin-level HTML summary. Browser smoke test recorded a simulated provider returning 503 and verified the exported error count. Default suite passed 89 tests with 16 environment-dependent skips. Customer recordings, journey-step correlation, backend outcome verification and integration into workspace reports remain pending.

## Node runtime and baseline

On 2026-11-28 the working tree was clean and the fast-forward pull was up to date. Node v24.22.3 ran the baseline. The initial install failed creating the default npm cache. With a writable workspace cache, npm ci --ignore-scripts installed 18 packages. npm test reported 105 tests, 89 passed, 16 skipped and zero failed. All five benchmark suites passed with zero mismatches. npm audit --audit-level=high reported zero vulnerabilities. After adding the engine constraint and .nvmrc, the clean install and test run again passed with the same counts.

### Vulnerability reporting

Added root SECURITY.md with private reporting guidance and a fallback contact request. Checked that its local threat-model link points to a nonempty tracked document. Git diff whitespace validation passed.

### License decision
The owner selected the unlicensed option. Verified both root npm metadata entries declare UNLICENSED. Third-party package license entries are preserved.

### Public repository guidance
Updated contributor guidance and the current status summary following the owner's confidentiality decision. Verified the dated history up to this entry is byte-identical to the prior revision.

### PostgreSQL coverage gate after repository hygiene
On Node 24, bash test/postgres-docker.sh passed all 105 tests with zero skips. Aggregate coverage reached 97.66% lines, 92.51% branches and 96.92% functions. The report, scan-job and entitlement restore comparison passed.

### viewport-meta static observation
Version 1 adds unscored presence or syntax evidence and updates both regression baselines. Node tests passed 90 with 16 skips.

### open-graph-basics static observation
Version 1 adds unscored presence or syntax evidence and updates both regression baselines. Node tests passed 91 with 16 skips.

### robots-noindex static observation
Version 1 adds unscored presence or syntax evidence and updates both regression baselines. Node tests passed 92 with 16 skips.

### image-alt-coverage static observation
Version 1 adds unscored presence or syntax evidence and updates both regression baselines. Node tests passed 93 with 16 skips.

### Browser capture design
Documented the independent egress boundary, sandbox requirements and planned offline acceptance criteria in ADR_BROWSER_CAPTURE.md. The offline API rejection test passed (1 passed, 0 skipped). Network acceptance scenarios remain design requirements.

### CI lint and final scanner verification
Pinned ESLint 10.16.0 and enabled four correctness rules on source and tests. A clean install and npm run lint passed without source rewrites. npm audit --audit-level=high reported zero vulnerabilities. Both generated regression reports matched their baselines byte-for-byte. All five benchmark suites passed. The network-isolated Docker fixture check passed. PostgreSQL coverage passed all 110 tests with 97.69% lines, 92.48% branches and 97.03% functions. Backup and restore verification passed.

### Repository assessment workspace
Added a local workspace form for Git inventories and imported Ambient Code AgentReady 1.0.0 assessment JSON. File-presence results and imported ratings have separate labels. Lint and two repository assessment tests passed.

### Public GitHub repository inventory
The local repository form accepts public GitHub repository URLs and reads bounded GitHub API revision and tree metadata. The report identifies the assessed revision. Three repository tests passed, including a mocked API response, host restriction and truncated-tree rejection. Lint passed.

### Authorized multi-site import
Added an operator import for permission-referenced site outcomes. The import test used synthetic inputs and exercised candidate construction, permission rejection, field minimization and template-group separation. Default suite passed 98 tests with 16 environment-dependent skips. Lint passed.

### Product architecture review
Reviewed the local repository UI, GitHub revision inventory, fixture queue, report boundaries and offline import flow. Documented the proposed client-project and target hierarchy, current gaps and acceptance criteria in PRODUCTION_ARCHITECTURE.md. Verified the documentation diff with git diff --check.
