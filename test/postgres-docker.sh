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
