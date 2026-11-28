# Isolated browser capture

Status: proposed. The released scan queue accepts controlled fixtures. A future browser worker requires a separate release decision and verification of the gates below.

## Trust boundary

Use an ephemeral non-root browser worker per job, with the Chromium sandbox enabled. Reject launch settings that disable the sandbox, site isolation or web security. Give the worker a read-only root, bounded temporary storage, CPU, process, memory and wall-time limits. Keep credentials, host mounts, database routes and control-plane sockets outside the worker.

Enforce the proxy as the only network destination at the network namespace or firewall boundary. Browser interception provides observability. The proxy must validate every destination, resolve and check all addresses, pin the connection and check the peer. Repeat authorization on each redirect. Apply one shared request, byte and time budget across frames and subresources. Deny unapproved protocols, direct DNS, UDP and background traffic. Block service workers, downloads, popups and side-effecting actions in passive capture. HTTP method alone cannot establish that a URL is safe.

## Offline release tests

| Condition in an isolated synthetic network | Required observation |
| --- | --- |
| A permitted hostname changes to an internal address | No connection reaches the internal listener. Record a denied destination. |
| A redirect chain leaves the allowed scope or exhausts the hop budget | Stop at the first denied hop. Verify the destination received zero requests. |
| A service worker attempts background retrieval after navigation | Registration is blocked and the external listener receives zero requests. |
| A subframe or direct connection avoids browser interception | Independent network policy denies it. Compare proxy and listener logs. |
| The proxy fails, budgets expire or the sandbox cannot start | End the job, discard its profile and report incomplete evidence. |

The existing queue rejection test runs offline. The network acceptance tests above require the proposed isolated harness. A passing queue test alone cannot release the browser worker.
