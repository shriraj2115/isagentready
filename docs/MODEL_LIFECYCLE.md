# First-party remediation model lifecycle

The first model estimates whether a verified repair to a particular static
rule will improve an independently checked task. This is a supervised
Beta-Binomial baseline keyed by rule ID and version, with a Beta(1,1) prior.
Inference emits the posterior mean and sample support. It abstains below
three training examples or when the feature version is unsupported. This
threshold is for development. Production thresholds require calibration.

## Implemented integration

1. A scan yields versioned findings and a deterministic readiness score.
2. An offline operator supplies a version 1 label dataset to
   `node src/train-remediation.js dataset.json candidate.json`.
   Each row has `id`, `group`, `ruleId`, `ruleVersion`, `improved` and
   `split` (train or holdout). A group identifies a site or template family.
   The dataset declares `synthetic` or `authorized-labeled` provenance.
   The command checks the declared structure and separation. Data approval
   remains an operator responsibility.
3. Training writes a candidate artifact with the input SHA-256, model and
   holdout metrics. Evaluation version 2 compares Brier loss against a
   smoothed global success rate fitted on training rows only. It reports
   covered-subset loss and whole-holdout loss with the baseline substituted
   for abstentions, alongside prediction and abstention counts.
4. `node src/shadow-remediation.js candidate.json scan-report.json` reads
   a saved scan, ranks supported failed rules, and lists abstentions. It
   produces separate advisory output. It has no write access to the source
   report through this interface and does not change scan policy or ARI.

## Continuous improvement and release

- Capture confirmed before-and-after task outcomes from authorized work.
  Obtain separate training permission, redact unnecessary page data and keep
  label provenance and reproducible replay references in the private dataset.
- Periodically freeze a reviewed label batch. Keep related sites and
  templates together. Use separate development and sealed promotion
  holdouts so retraining choices cannot tune directly to the release set.
- Train a new candidate on each approved snapshot. Run regression fixtures
  and evaluate against the incumbent and deterministic priority baseline.
  Require prespecified coverage, calibration, ranking utility, segment
  performance and cost thresholds. The current Brier check is development
  evidence only.
- Review the artifact and metrics privately. Shadow candidates against the
  same scans before a gated rollout. Track abstentions, verified outcomes,
  latency and cost with dataset and model lineage. Retain the previous
  approved version for rollback and fall back to deterministic ordering.
- Use monitoring and verified outcomes to request new labels and start the
  next reviewed cycle. Keep inference separate from label ingestion.
  Public submissions do not update model weights during a scan.

The repository tests exercise offline training and shadow inference on
synthetic data. Scheduled retraining, production model registry, real-site
evaluation, drift monitoring and promotion are pending.

### Offline candidate review

Run `node src/review-remediation.js candidate.json policy.json` using a
policy chosen before evaluation. Policy version 1 specifies `minHoldout`
as a positive row count, `minCoverage` as a fraction from zero to one,
and `minBrierGain` as a positive absolute reduction in whole-holdout Brier
loss relative to the training-only baseline. The command holds synthetic
candidates and reports every unmet threshold. Exit codes are 0 for meeting
the offline thresholds, 2 for a hold, and 1 for invalid input.

For reproducible review, pass the original dataset as the third argument.
The reviewer reruns training and holdout evaluation and requires the entire
candidate artifact to match, including its dataset fingerprint. Reports
show whether reproduction was verified or unchecked. Reproduction proves
consistency with the supplied dataset and current trainer. Provenance
authentication, independent sealed-holdout evaluation, incumbent
comparison and promotion still require separate verification.

### Independent holdout evaluation

Run `node src/evaluate-remediation-holdout.js candidate.json development.json independent.json`.
The independent dataset uses the same version 1 row format and contains only
holdout rows. It must use group and row identifiers distinct from both
development splits. The command reproduces the candidate, evaluates on the
separate data using the development-trained baseline, and emits separate
dataset fingerprints and evaluation metrics. Independence depends on accurate
group assignment and custody of the holdout. Keep it sealed from development.

### Refresh a reviewed training snapshot

1. Turn separately authorized, verified before-and-after task outcomes into
   a version 1 training batch. Use stable row IDs and site/template groups,
   with `split: "train"` on every new row. A scan alone does not supply a
   verified improvement label.
2. Run `node src/refresh-remediation-data.js development.json batch.json refreshed.json`.
   This writes a new snapshot with both input fingerprints, preserves the
   original holdout, and rejects duplicate row IDs, reused holdout groups,
   and mismatched provenance. Store the original batch and snapshot
   privately for reproduction.
3. Train a new candidate from `refreshed.json`. Reproduce it during review,
   then evaluate it on an independently held-out snapshot. Compare against
   the incumbent on the same evaluation data before deciding whether to
   change recommendations.

This operator-run path updates learned counts from new labels. Automatic
label collection, scheduled execution, incumbent comparison and production
promotion remain pending.

### Run training in Docker

Use Docker Engine and Compose on a trusted host. Prepare separate private
input and output directories that already exist. Put the reviewed dataset
in the input directory as `dataset.json`, and run:

```bash
export TRAINER_INPUT=/absolute/path/to/input
export TRAINER_OUTPUT=/absolute/path/to/output
export TRAINER_UID=$(id -u) TRAINER_GID=$(id -g)
docker compose -f compose.trainer.yml run --build --rm trainer
```

Run from a non-root operator account. The job writes
`candidate.json` to the output directory and refuses an existing destination.
The container has no external network interface or database credentials.
Its root filesystem and input mount are read-only. The image contains only
the offline trainer and review commands. Keep the directories and their
backups private. `bash test/trainer-docker.sh` verifies the actual container
run against the native trainer and checks the isolation configuration.
