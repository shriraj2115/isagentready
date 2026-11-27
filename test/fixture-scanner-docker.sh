#!/usr/bin/env bash
set -euo pipefail

job_dir=$(mktemp -d)
trap 'rm -rf "$job_dir"' EXIT
mkdir -m 700 "$job_dir/input" "$job_dir/output"
export SCANNER_INPUT="$job_dir/input" SCANNER_OUTPUT="$job_dir/output"
export SCANNER_UID=$(id -u) SCANNER_GID=$(id -g)
if [[ "$SCANNER_UID" == 0 ]]; then
  echo 'Run the scanner smoke test as a non-root user.' >&2
  exit 1
fi
cp test/fixtures/regression-baseline.html "$SCANNER_INPUT/fixture.html"
compose=(docker compose -f compose.fixture-scanner.yml)
"${compose[@]}" run --build --rm scanner
node src/scan-controlled-fixture.js "$SCANNER_INPUT/fixture.html" "$job_dir/native.json"
node src/compare-reports.js --fail-on-change "$job_dir/native.json" "$SCANNER_OUTPUT/report.json"
"${compose[@]}" run --rm scanner -e '
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  assert.notEqual(process.getuid(), 0);
  assert.deepEqual(Object.keys(require("node:os").networkInterfaces()), ["lo"]);
  assert.equal(process.env.ISAGENTREADY_DATABASE_URL, undefined);
  assert.equal(fs.existsSync("/app/docs"), false);
  assert.throws(() => fs.writeFileSync("/input/probe", "probe"), { code: "EROFS" });
'
