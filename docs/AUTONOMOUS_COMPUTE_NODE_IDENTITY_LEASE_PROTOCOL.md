# AIVAULT Node Identity & Lease Protocol — Phase 1

Status: DESIGN ONLY / NOT IMPLEMENTED.
Repository: `m9wmtcb782-arch/AIVAULT`.
Target branch: `feature/autonomous-compute-core-phase1`.
Date: 2026-12-26.

## 1. Verified database compatibility

Read-only catalog inspection of the connected first-base Supabase project confirmed:

- `compute_mesh_nodes.node_id` is unique.
- `compute_mesh_tasks.task_id` is unique.
- `compute_mesh_assignments.assignment_id` is unique.
- `compute_mesh_assignments(task_id, node_id, slice_index)` is unique.

The lease table now references only the unique `assignment_id`. Task, node and slice values must be read from the referenced assignment row and checked against the authenticated node. This avoids duplicating those identifiers in the lease row and eliminates inconsistent cross-column bindings. Catalog compatibility does not prove the full migration applies cleanly.

## 2. Identity principals

### Human owner
- Authenticate with a verified Supabase Auth user JWT.
- Derive owner identity from validated JWT subject / `auth.uid()`; never accept `owner_user_id` as authority from JSON.
- Owner can consent, set resource caps, suspend, revoke and rotate credentials only for nodes they own.
- Consent must record a versioned statement, task classes, CPU/GPU/storage/runtime caps, and timestamp.
- Request-body booleans such as `approved: true` are never proof of approval.

### Compute node
- Every enrolled node has one server-generated opaque node ID. The backend first creates an inactive `compute_mesh_nodes` placeholder row (`OFFLINE`, unavailable), then binds it to the authenticated owner in `compute_node_ownership`. The request body cannot choose the node ID.
- Node identity is derived from the credential record after successful authentication, not from a request parameter.
- Store only a SHA-256 verifier for a high-entropy random token in the RLS-enabled `public.compute_node_credentials` table. The table has no anon/authenticated privileges and is accessed only by the service-role Edge Function; never store or log the raw token.
- Return the raw enrollment token once, over TLS, after owner-authenticated enrollment. Never place it in a URL, browser localStorage, analytics, logs, or task payload.
- A first enrollment inserts one credential verifier. Duplicate/concurrent enrollment is rejected to prevent returning a token that another request has already overwritten. Rotation is not implemented in this draft; revoke immediately denies future requests.
- Credential lookup must use a hash of the presented token and a constant-time verifier comparison where applicable.

### Trusted backend producer
- Each backend producer gets a distinct identity and explicit action scope.
- No shared public literal header, user-agent, caller-supplied role, or body field can establish backend identity.
- Keep service credentials server-side and never forward a service-role key to a worker or browser.
- Task creation and scheduler administration are backend-only unless a separately authenticated owner route is intentionally defined.

## 3. Endpoint contract

All endpoints are additive. Do not change or disable legacy Coordinator actions until caller migration and regression tests are complete.

| Endpoint | Required principal | Authorization rule | Minimum response |
|---|---|---|---|
| `POST /compute/v1/discovery/scan` | Backend discovery service | Allowlisted sources only; metadata retrieval only | Candidate IDs and source metadata |
| `POST /compute/v1/discovery/verify` | Backend verifier | Verify provider terms, region, capacity, price and expiry | Verified/rejected with evidence |
| `POST /compute/v1/nodes/consent` | Human owner JWT | Node must belong to `auth.uid()`; explicit versioned consent | Node ID, consent version, limits |
| `POST /compute/v1/nodes/enroll` | Human owner JWT | Existing consent must be active; server generates node ID and token | Raw token exactly once; node metadata |
| `POST /compute/v1/nodes/heartbeat` | Node credential + owner JWT (initial draft) | Node ID comes only from authenticated credential | Accepted timestamp, next heartbeat interval |
| `POST /compute/v1/nodes/benchmark` | Node credential | Node can submit evidence only for itself | Benchmark receipt and pass state |
| `POST /compute/v1/tasks/lease` | Node credential | Active consent, benchmark pass, capacity, eligible free resource and compatible assignment | Task + assignment + one-time lease token |
| `POST /compute/v1/tasks/heartbeat` | Node credential + lease token | Lease must match authenticated node, referenced assignment and expiry | Lease expiry and checkpoint acknowledgement |
| `POST /compute/v1/tasks/result` | Node credential + lease token | Same binding; result schema and size limits; idempotent completion | Accepted/rejected receipt |
| `POST /compute/v1/tasks/recover` | Scheduler backend | Expired lease only; attempts below max; assignment still recoverable | Requeued or terminal status |
| `POST /compute/v1/nodes/revoke` | Human owner JWT | Owner must own node; revoke node token and active leases | Revocation timestamp |

## 4. Lease invariants

1. Lease token is generated with a cryptographically secure random generator and returned once.
2. Only its hash is stored.
3. A lease row references exactly one unique `assignment_id`; it does not duplicate task, node or slice identifiers.
4. Every lease operation joins the referenced assignment and verifies its task/node/slice against the authenticated node and current assignment state.
5. Heartbeat cannot extend a revoked, completed, failed, or already expired lease.
6. Completion is idempotent; replay cannot create a second completion or overwrite a terminal result.
7. Retry increments `attempt_count` atomically and cannot exceed `max_attempts`.
8. Recovery is scheduler-only and uses row locking / atomic compare-and-set to prevent duplicate claims.
9. Checkpoint references must be opaque object identifiers, not arbitrary URLs or executable paths.
10. Task result payloads have explicit size/type limits and are treated as untrusted data.

## 5. Scheduling and zero-spend invariants

- Default allow only verified resources with `cost_class = 'free'`.
- `paid`, `trial`, and `unknown` are denied by default.
- A free label is not sufficient by itself: terms, quotas, expiry, region and resource limits must be verified and rechecked before scheduling.
- No auto-acceptance of credit cards, billing setup, trials, upgrades, or paid fallback.
- No remote shell execution, arbitrary install script execution, or command-and-control behavior during discovery.
- Node work is limited to owner-approved task classes and resource/time caps.
- Nodes must be able to pause work and revoke consent without penalty.

## 6. Browser worker security

A browser worker is not equivalent to a trusted headless node:
- Do not persist a durable node token in localStorage, IndexedDB, URL query parameters, or service-worker caches.
- Prefer an owner-authenticated enrollment exchange and a short-lived, narrowly scoped session held only in memory.
- Browser session must be revocable and expire quickly; XSS can still steal in-memory bearer credentials, so CSP, output encoding, dependency control and origin restrictions remain required.
- Do not expose service-role credentials or backend producer credentials to browser code.
- Browser workers must never receive arbitrary shell commands, executable scripts, secrets, or unrestricted filesystem access.
- If these protections cannot be met, browser workers remain test-only and cannot join production scheduling.

## 7. Negative authorization test matrix

Before any production route is enabled, test at minimum:

| Test | Expected |
|---|---|
| No credential | 401 |
| Malformed / expired / revoked node token | 401 |
| Valid node A token with body claiming node B | 403; no writes |
| Owner A attempting to consent/revoke node B | 404 or 403; no writes |
| Node token attempting task creation | 403 |
| Node asking for an incompatible task | No lease |
| Node with expired consent | No lease |
| Node with failed/stale benchmark | No lease |
| Unknown / trial / paid resource under zero-spend mode | No dispatch |
| Lease token used by a different node | 403; no writes |
| Expired lease heartbeat/result | 409 or 410; no state extension |
| Duplicate result submission | Same idempotent receipt; no duplicate side effects |
| Attempt count at maximum | No recovery/requeue |
| Revoked node with an active lease | Lease cancelled/denied; no further work |
| Oversized / malformed result payload | 400 or 413; no partial write |
| Arbitrary callback URL / install command in discovery metadata | Rejected or stored as inert text only |

## 8. Rollout sequence

1. Finish source and deployed-function caller inventory.
2. Validate the Phase 1 migration in an isolated database clone, including rollback.
3. Implement the new endpoints in a separate Edge Function; do not mutate the legacy Coordinator first.
4. Add unit tests for credential hashing, owner scoping, lease state machine and idempotency.
5. Add integration tests with synthetic owners and nodes; verify negative cases above.
6. Migrate one controlled self-hosted test node with explicit owner consent.
7. Observe heartbeat, benchmark, lease, result and recovery without dispatching real user workloads.
8. Migrate known browser/server callers one at a time; preserve rollback.
9. Only after all callers are accounted for and runtime tests pass, propose disabling legacy unauthenticated routes.
10. Production deployment requires a separate explicit approval.

## 9. Current blockers

- Full repository caller search is not yet reliable: GitHub code search returned no results for known identifiers in this pass. This is a search-index limitation, not proof of no callers.
- Several server-side function source paths remain unresolved.
- Full request extraction for NN Node, GPU Test and some worker pages remains incomplete.
- Migration has not been applied to an isolated database.
- A first isolated Edge Function implementation for owner consent, one-time enrollment, owner-bound node-token heartbeat and revocation is now present in the PR branch. Token rotation is not implemented. It is not deployed; no credential has been issued; unit tests have not been executed.

The protocol remains a design artifact with partial owner/node lifecycle and narrow atomic assignment-lease claim drafts in the PR branch; none are deployed. The lease RPC is a SECURITY INVOKER function with service-role-only execution, and it releases no task payload. It makes no production changes and grants no new permissions.
