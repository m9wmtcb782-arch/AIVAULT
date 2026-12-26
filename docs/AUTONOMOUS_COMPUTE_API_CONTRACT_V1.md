# AIVAULT Autonomous Compute Core — API Contract v1

Status: CONTRACT + PARTIAL REFERENCE IMPLEMENTATION. Owner consent, enrollment, heartbeat and revoke handlers are drafted in `supabase/functions/aivault-compute-core-v1/index.ts` on the PR branch. They are not deployed. Discovery, benchmark, lease and recovery routes remain proposal-only.

## 1. Design rules

- Keep the current Coordinator route surface backward-compatible during migration.
- All new control-plane actions are server-mediated. Browser workers never receive the Supabase service-role key.
- A node identifier is a locator, not proof of identity.
- A node may receive work only when its ownership record is `consented` or `enrolled`, not revoked/suspended, and its task class/resource limits permit the work.
- Discovery results are untrusted leads. Discovery must not register, install, execute, or claim a resource.
- Never accept owner approval, benchmark success, cost class, or compliance state solely as caller-supplied booleans.
- Store only hashes of high-entropy node and lease credentials. Return raw credentials once over an authenticated enrollment channel; do not put them in URLs or localStorage.
- Every state-changing operation writes an audit event with actor, target, action, decision, timestamp, and request correlation ID. Do not log raw credentials.
- No external provider may be invoked unless its current terms, zero-cost status, payment-method requirement, usage cap, and workload permission have been verified.

## 2. Authentication classes

| Caller | Authentication | Permitted scope |
|---|---|---|
| Signed-in owner | Supabase user JWT validated server-side with `auth.getUser` | Discover, consent, revoke, inspect own nodes |
| Headless enrolled node | Node token verified against service-role-only credential hash in `public.compute_node_credentials` | Heartbeat, capability report, claim/renew/complete only its assigned lease |
| Browser worker | Short-lived node session minted after signed-in owner consent | Narrow browser-safe task classes; session kept in memory |
| Internal service | Dedicated high-entropy service identity, stored as environment secret | Explicit allowlisted service-to-service routes |
| Anonymous visitor | None | Public, sanitized discovery catalogue only if separately approved |

Do not treat a shared public header, node ID, agent display name, or caller-provided role as authentication.

## 3. Proposed action contracts

The following are logical action names. The four owner/node lifecycle handlers are implemented as a non-deployed draft; heartbeat currently requires both the owner's JWT and node token. Credential rotation, all benchmark, discovery, lease and recovery actions remain design-only.

### `discovery.scan`

Request:
- `source_kinds[]`: self_hosted, volunteer_node, free_cloud, open_compute
- `region?`
- `max_results?`

Rules:
- Read-only discovery.
- Do not create accounts, accept terms, start trials, launch instances, or run remote code.
- Store source URL, observation time, price class (free/paid/trial/unknown), terms URL, expiry and evidence.
- Unknown cost or terms must remain `unknown`, not be treated as free.

Response:
- Candidate IDs and evidence summary.
- Explicitly state that candidates are not enrolled or authorized.

### `discovery.verify`

Request:
- `candidate_id`
- `verification_profile_version`

Rules:
- Re-check current provider terms, billing/payment requirement, quotas, GPU/VRAM, runtime, storage, network, region and permitted inference workloads.
- Verification expires; a stale verification cannot authorize new work.
- Do not invoke paid endpoints or create billable resources.

Response:
- `verified | rejected | unknown`
- Evidence references and `verified_at` / `expires_at`.

### `node.consent`

Request:
- Authenticated owner JWT.
- Candidate or already-registered node reference.
- Consent version and explicit task classes/resource caps.

Rules:
- Verify owner identity server-side.
- Present exact CPU/GPU/runtime/storage/network limits before acceptance.
- Record accepted version/time and an audit event.
- A service agent cannot consent on behalf of a human owner unless a separately verified delegation exists.

Response:
- Consent receipt ID, state and approved limits. No node credential yet.

### `node.enroll`

Request:
- Authenticated owner session plus consent receipt.
- Requested hardware/capability metadata only; the server generates the node ID and creates an inactive placeholder in `compute_mesh_nodes`.

Rules:
- Verify consent and owner identity. Generate a node ID server-side, insert `compute_mesh_nodes` with `status='OFFLINE'` and `available=false`, then insert the matching `compute_node_ownership` row. Do not accept a caller-selected node ID.
- Generate a cryptographically random, high-entropy node token server-side or use a proof-of-possession protocol.
- Store only the SHA-256 verifier in RLS-enabled `public.compute_node_credentials`, with no anon/authenticated table grants or policies. Initial enrollment is one-time; duplicate enrollment is rejected. Token rotation is not implemented.
- Return the raw token once over TLS to the authenticated owner/node; never log it.
- Existing legacy nodes are not automatically enrolled.

Response:
- Node ID, enrollment state, one-time credential delivery and required rotation date.
- Do not return stored hashes.

### `node.heartbeat`

Request:
- Owner JWT plus node token for this initial draft; a dedicated short-lived headless session is not implemented.
- Node health, resource availability and agent version.

Rules:
- Authenticate the credential before accepting any node ID or state.
- Reject revoked/suspended nodes.
- Heartbeat cannot expand consent limits or change owner.
- Do not trust reported capabilities until benchmark evidence exists.

Response:
- Accepted state, server time, next heartbeat interval and allowed task classes.

### `node.benchmark`

Request:
- Authenticated node session.
- Benchmark suite/version and measured results.

Rules:
- Benchmark workload must be bounded, non-invasive and consent-scoped.
- Server records benchmark provenance and suite version.
- Mark results as self-reported until independently attested.
- Never infer model compatibility from GPU name alone.

Response:
- Benchmark record ID, verification level and compatible workload classes.

### `task.lease` — partial reference implementation

Request:
- Authenticated enrolled node session.
- Supported task classes and available resource envelope.

Rules:
- Initial handler accepts an `assignment_id` only; the database resolves it and verifies that the assignment is already bound to the authenticated node. This is a narrow claim operation, not automatic scheduler selection.
- The atomic database RPC locks the assignment row, checks node ownership/enrollment, READY + available state with a heartbeat no older than two minutes, consented task class, a passing benchmark no older than seven days, allowlisted task type, retry count and current lease state.
- Create a cryptographically random lease token; store only its hash.
- Insert or rotate one lease row referencing the unique `assignment_id` only. Do not copy task/node/slice identifiers into the lease row. Concurrent claims serialize on the assignment row.
- Resolve the referenced assignment from `compute_mesh_assignments` and verify its task, node and slice against the authenticated node. The current v1 RPC deliberately does not return task payloads until payload schemas and worker sandboxes are reviewed. The SQL function has not yet been executed against PostgreSQL; runtime semantics remain REQUIRES TEST.

Response:
- Assignment/task identifiers and allowlisted task metadata only; no task payload is released in this draft.
- One-time lease token, expiry and attempt count.

### `task.heartbeat`

Request:
- Lease token and progress.

Rules:
- Verify lease hash, resolve its `assignment_id`, and verify assignment task/node/slice, authenticated node identity and expiry.
- Progress is monotonic unless a documented retry reset occurs.
- Heartbeat cannot extend a lease beyond task policy or node consent.

Response:
- Renewed expiry or a terminal/rejected state.

### `task.complete` / `task.fail`

Request:
- Lease token, result/checkpoint reference or bounded error summary.

Rules:
- Verify lease and referenced assignment/node binding.
- Validate result size, type, checksum and task output schema.
- Idempotency key prevents duplicate completion.
- Never accept completion for another node's assignment.
- Failed/expired work is requeued only after server-side retry and idempotency checks.

Response:
- Accepted/rejected, authoritative task state and next permitted action.

### `node.revoke`

Request:
- Authenticated owner JWT or separately audited administrator authorization.
- Node ID and reason code.

Rules:
- Stop new task dispatch immediately.
- Revoke credential verifier and browser sessions.
- Mark active leases for safe cancellation/checkpoint according to task policy.
- Do not delete audit evidence or completed results.

Response:
- Revocation receipt and outstanding lease disposition.

## 4. State machines

Node:
`DISCOVERED -> VERIFIED -> CONSENTED -> ENROLLED -> BENCHMARKED -> ACTIVE`

Exceptional states:
`REJECTED`, `SUSPENDED`, `REVOKED`, `EXPIRED`.

Lease:
`LEASED -> RUNNING -> COMPLETED`

Exceptional transitions:
`LEASED/RUNNING -> FAILED | EXPIRED | CANCELLED`.
Retry creates a new attempt under server policy; it must not silently reuse an expired token.

## 5. Error contract

Use stable machine-readable codes:
- `AUTH_REQUIRED`
- `AUTH_INVALID`
- `NODE_NOT_ENROLLED`
- `NODE_REVOKED`
- `CONSENT_REQUIRED`
- `SCOPE_NOT_ALLOWED`
- `BENCHMARK_REQUIRED`
- `RESOURCE_INCOMPATIBLE`
- `COST_POLICY_BLOCKED`
- `LEASE_EXPIRED`
- `LEASE_BINDING_MISMATCH`
- `TASK_NOT_AVAILABLE`
- `IDEMPOTENCY_CONFLICT`
- `RATE_LIMITED`
- `INTERNAL_ERROR`

Do not expose credential hashes, service configuration, private metadata, or other nodes' task payloads in error responses.

## 6. Required audit fields

At minimum:
- `event_id`, `occurred_at`, `request_id`
- `actor_type`, `actor_id` (non-secret identifier)
- `action`, `target_type`, `target_id`
- `decision`, `reason_code`
- `policy_version`, `credential_version` where applicable

Audit events must not contain raw tokens, authorization headers, passwords, or full private keys.

## 7. Implementation order

1. Finish caller inventory for Coordinator, Bridge, live voice, dark-star-compute and all browser workers.
2. Add server-side authentication helpers and negative tests without changing legacy routes.
3. Implement owner consent and enrollment for one self-owned test node.
4. Implement node heartbeat and revocation.
5. Implement benchmark evidence and eligibility policy.
6. Implement lease claim/renew/complete with cross-node denial tests.
7. Migrate one browser worker using short-lived in-memory sessions.
8. Only after regression tests, migrate remaining callers and deprecate unauthenticated legacy paths.
9. Test one real inference workload on an explicitly authorized, zero-cost node.
10. Test interruption, lease expiry, retry, checkpoint recovery and zero-cost evidence.

No route should be marked complete until tests prove both allowed and denied cases.

## Current draft limitations

- `aivault-compute-core-v1` currently requires a Supabase user JWT for all actions; node heartbeat additionally requires `x-aivault-node-token`.
- Browser origins must be explicitly configured in `AIVAULT_COMPUTE_ALLOWED_ORIGINS`; wildcard CORS is not used.
- Enrollment is one-time; duplicate enrollment is rejected. Credential rotation, rate limiting and audit-event persistence are not implemented.
- Heartbeat keeps the mesh node unavailable (`available=false`) until benchmark and scheduler controls are implemented.
- Task leasing, execution, discovery, recovery and provider invocation are not implemented. No billing or external provider is called.

## Atomic lease draft status

`POST action=lease` is implemented in the PR branch and calls `public.claim_compute_assignment_lease_v1`. The RPC is a SECURITY INVOKER transaction function, executable only by `service_role`. It serializes claims by locking the canonical assignment row, enforces node binding, consent scope, READY/available state with a heartbeat no older than two minutes, allowlisted CPU/GPU test types, a passing benchmark from the last seven days, lease expiry and maximum attempts. It returns no task payload. It cannot succeed until a future benchmark flow records passing evidence and an authorized activation path sets the node available. Lease heartbeat, completion, failure and recovery are not implemented.
