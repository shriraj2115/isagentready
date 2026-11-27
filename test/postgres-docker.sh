#!/usr/bin/env bash
set -euo pipefail
export ISAGENTREADY_POSTGRES_PASSWORD=$(node -p 'require("node:crypto").randomBytes(24).toString("hex")')
export ISAGENTREADY_POSTGRES_PORT=0
project="iar-pg-test-$$"
compose=(docker compose -p "$project" -f compose.postgres.yml)
trap '"${compose[@]}" down --volumes' EXIT
"${compose[@]}" up -d --wait
address=$("${compose[@]}" port postgres 5432)
export ISAGENTREADY_TEST_DATABASE_URL="postgresql://isagentready:$ISAGENTREADY_POSTGRES_PASSWORD@$address/isagentready"
npm run test:coverage

# Exercise restore inside this temporary cluster using synthetic test data.
restore_dir=$(mktemp -d)
backup="$restore_dir/backup.dump"
trap 'rm -rf "$restore_dir"; "${compose[@]}" down --volumes' EXIT
"${compose[@]}" exec -T postgres pg_dump -U isagentready -d isagentready -Fc > "$backup"
"${compose[@]}" exec -T postgres createdb -U isagentready isagentready_restore
"${compose[@]}" exec -T postgres pg_restore -U isagentready -d isagentready_restore --exit-on-error < "$backup"
for table in scanner_reports fixture_scan_jobs scanner_report_entitlements; do
  query="COPY (SELECT * FROM $table ORDER BY 1) TO STDOUT"
  "${compose[@]}" exec -T postgres psql -X -v ON_ERROR_STOP=1 -U isagentready -d isagentready -c "$query" > "$restore_dir/original"
  "${compose[@]}" exec -T postgres psql -X -v ON_ERROR_STOP=1 -U isagentready -d isagentready_restore -c "$query" > "$restore_dir/restored"
  test -s "$restore_dir/original"
  cmp "$restore_dir/original" "$restore_dir/restored"
done
echo 'PostgreSQL report, scan-job and entitlement restore verified.'
