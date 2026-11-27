#!/usr/bin/env bash
set -euo pipefail

job_dir=$(mktemp -d)
trap 'rm -rf "$job_dir"' EXIT
mkdir -m 700 "$job_dir/input" "$job_dir/output"
export TRAINER_INPUT="$job_dir/input" TRAINER_OUTPUT="$job_dir/output"
export TRAINER_UID=$(id -u) TRAINER_GID=$(id -g)
if [[ "$TRAINER_UID" == 0 ]]; then
  echo 'Run the trainer smoke test as a non-root user.' >&2
  exit 1
fi

cat > "$TRAINER_INPUT/dataset.json" <<'JSON'
{"version":1,"source":"synthetic","rows":[
  {"id":"1","group":"a","ruleId":"document-title","ruleVersion":1,"improved":true,"split":"train"},
  {"id":"2","group":"b","ruleId":"document-title","ruleVersion":1,"improved":true,"split":"train"},
  {"id":"3","group":"c","ruleId":"document-title","ruleVersion":1,"improved":true,"split":"train"},
  {"id":"4","group":"d","ruleId":"document-title","ruleVersion":1,"improved":true,"split":"holdout"}
]}
JSON
node src/train-remediation.js "$TRAINER_INPUT/dataset.json" "$job_dir/expected.json"
docker compose -f compose.trainer.yml run --build --rm trainer
cmp "$TRAINER_OUTPUT/candidate.json" "$job_dir/expected.json"

docker compose -f compose.trainer.yml run --rm trainer -e '
  const assert = require("node:assert/strict");
  const fs = require("node:fs");
  assert.notEqual(process.getuid(), 0);
  assert.deepEqual(Object.keys(require("node:os").networkInterfaces()), ["lo"]);
  for (const path of ["/app/probe", "/input/probe"]) {
    assert.throws(() => fs.writeFileSync(path, "probe"), { code: "EROFS" });
  }
'
