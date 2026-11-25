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
