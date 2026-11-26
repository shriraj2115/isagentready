# Implementation order and acceptance gates
0. Inspect repository/hosting; verify privacy, name/domain, IP ownership, threat model and protocol sources. Document architecture and ADRs.
1. Secure bounded HTTP scanner + local controlled fixtures; reject SSRF/redirect attacks; real findings and evidence; no unsafe networking.
2. Isolated browser capture; prove worker network separation with negative tests; static/rendered semantics and accessibility checks; timeouts/inconclusive states.
3. Deterministic rule registry, scope-aware provisional ARI, persistence, minimal public scanner/report UI locally. Test reproducibility, coverage, nonapplicability, plan neutrality, malicious report content. No invented score for unsupported scope.
4. Agent Interaction Graph prototype + AgentBench ground truth; measure mapping errors; private CARE experiments and baseline comparison. Separate research track.
5. Validation and security review, IP/name/domain clearance, cost measurement; limited public beta only upon authorization. Document actual limitations.
6. Monitoring/diffs, ownership verification, notification preferences, authentication/tenant isolation, billing sandbox, verified reports. Live payments only with explicit approval.
7. Expand industry profiles, protocols and integrations (WordPress, CLI/MCP, then Shopify/Chrome/GitHub); prioritize actual demand. Authorized remediation with reviewable PRs, never auto-deploy.
Each gate: lint/typecheck/unit/integration/browser/security tests as applicable; record commands/results, unresolved risks and next tasks. No fabricated success or hidden failures. Update documentation. 

## Future scope — IsAgentReady website-analysis model

Develop a first-party machine learning model that helps users turn a submitted
website URL into prioritized, evidence-backed readiness findings and fixes.
This research depends on the secure URL-to-report workflow and a labeled
AgentBench dataset.

- **Analysis flow.** The scanner acquires permitted website evidence through
  the isolated worker. The model consumes structured scan findings and,
  when available, rendered evidence. Start with ranking findings and
  predicting which verified checks or fixes are likely to help. Link model
  recommendations to observed evidence and show uncertainty when confidence
  is low.
- **Training.** Train offline on controlled fixtures and authorized labeled
  captures, including before-and-after repair outcomes. Establish separate
  permission for training on submitted websites. Keep training and evaluation
  splits separate by site and template family, and version datasets, features,
  model weights and evaluation results.
- **Evaluation.** Compare a lightweight first-party model against the
  deterministic scanner and fixed-priority baseline on held-out sites.
  Measure false positives, missed findings, verified task outcomes, latency
  and cost per scan. Define acceptance thresholds before evaluation.
- **Product integration.** Keep crawl and network policy enforced at
  acquisition. Retain the deterministic score as the baseline. Pilot model
  recommendations with a fallback to the baseline when evidence is
  insufficient. Keep model weights and unpublished CARE research private.

The first offline implementation and release flow are documented in [Model lifecycle](MODEL_LIFECYCLE.md).
