# AIVAULT Autonomous Compute Core — Phase 1

Status: SCHEMA PROPOSAL + PARTIAL FUNCTION DRAFT — MIGRATION NOT APPLIED, FUNCTION NOT DEPLOYED.

## Scope

This phase adds a control-plane data model for resource discovery, node ownership/consent, private node credentials, benchmark evidence, and task leases. It does not change existing Coordinator or Bridge routes, existing compute tables, agent roles, or any deployment workflow.

## Existing-system findings

- The current Coordinator uses `compute_mesh_nodes`, `compute_mesh_tasks`, and `compute_mesh_assignments`.
- The older `aivault_compute_nodes` and `aivault_compute_tasks` schema contains owner and lease/retry concepts, but its task type constraint currently limits tasks to `compute_test` and version 1.
- The current mesh task table has no dedicated lease expiry, attempt counter, or owner/consent columns.
- The current mesh tables have RLS enabled, no policies listed in `pg_policies`, no anon/authenticated SELECT or INSERT grants, and service_role access.
- Existing Coordinator and browser Worker callers have not yet been fully migrated or proven compatible with a new credential protocol.

## New objects

1. `public.compute_resource_discovery`: discovered resource candidates; discovery is not permission to use a resource.
2. `public.compute_node_ownership`: owner, explicit consent, task scope, and resource limits for an enrolled mesh node.
3. `public.compute_node_credentials`: SHA-256 node-token verifier only; RLS enabled, no anon/authenticated privileges or policies, service-role Edge Function only. Raw credentials are generated once and returned only to the authenticated owner at enrollment. Rotation is not implemented in the draft.
4. `public.compute_node_benchmarks`: measured hardware and model-inference evidence.
5. `public.compute_task_leases`: lease lifecycle per existing assignment. Each lease references one unique `assignment_id`; task/node/slice identity is resolved from that assignment at request time and is not duplicated in the lease row.

All new tables have RLS enabled and no client-facing policies. Only service_role receives table grants.

## Security and design notes

- Discovery records are untrusted metadata. Never execute remote install scripts or commands supplied by a discovered provider.
- A resource must pass independent verification and explicit owner consent before enrollment.
- The raw node token and raw lease token must never be stored. Store only a cryptographic hash of a high-entropy random token.
- The migration adds only a service-role-only atomic lease RPC; it does not automatically authorize existing nodes or expose a public endpoint.
- No existing node is automatically grandfathered into the new ownership table.
- The draft enrollment handler validates the owner session, verifies consent, generates the token, and writes only its hash. It returns the raw token once. It does not yet implement token rotation or audit events.
- A server-side task-claim flow must bind the lease to the authenticated node and referenced assignment. Status/result routes must resolve the assignment and enforce the same binding.
- Do not use user-supplied booleans as owner approval.
- Do not switch existing browser workers until each caller is inventoried and migrated.
- Service-role functions must perform explicit authorization checks; RLS alone does not protect requests made with service_role.
- No paid provider, cloud account, free-trial signup, or external inference call is part of this phase.

## Validation required before applying

1. Apply forward SQL and rollback in an isolated database matching the project's PostgreSQL/Supabase version.
2. Confirm all five tables and indexes exist, RLS is enabled, and anon/authenticated have no privileges.
3. Confirm service_role grants for all five tables.
4. Test token hashing, one-time enrollment, revocation, owner-consent transitions, atomic concurrent lease claims, expiry/retry and max-attempt enforcement. Lease heartbeat/completion/recovery and token rotation remain unimplemented.
5. Test negative access paths for anon/authenticated and cross-node lease reads/writes.
6. Reconcile every Coordinator and Bridge caller before any route is switched.
7. Review migration naming/order and backup/restore plan.
8. Obtain separate release approval before production migration or deployment.

## API contract

See `docs/AUTONOMOUS_COMPUTE_API_CONTRACT_V1.md` for proposed authentication classes, request/response rules, state machines, error codes, audit requirements and staged rollout. The owner consent/enrollment, node heartbeat, revoke and narrow atomic assignment-lease claim handlers have a draft implementation in `supabase/functions/aivault-compute-core-v1/index.ts`; the lease transaction is `public.claim_compute_assignment_lease_v1`. Neither is deployed. Heartbeat requires both owner JWT and node token. Lease renewal, completion, failure, recovery, benchmark and discovery routes remain logical contracts only.

## Staging security check

Run `supabase/tests/autonomous_compute_core_phase1_security_check.sql` after applying the migration in an isolated project. It asserts RLS, no anon/authenticated table access, no client-facing policies, service_role table grants, and invoker-mode/service-role-only lease RPC execution. This script has not been run in an isolated database or against production.

## Rollback

See `rollback/20261226090000_autonomous_compute_core_phase1.rollback.sql`. Rollback drops the new atomic lease RPC and five new tables and their data. Export any needed records first. It does not modify existing compute objects.

## Edge Function draft constraints

- `aivault-compute-core-v1` currently requires a valid Supabase user JWT for every action. Node heartbeat additionally requires the node token in `x-aivault-node-token`.
- Set `AIVAULT_COMPUTE_ALLOWED_ORIGINS` to a comma-separated exact origin allowlist before browser calls. An unset allowlist denies browser-origin requests; no wildcard CORS is used.
- The first node enrollment is one-time. Duplicate enrollment is rejected; token rotation is not implemented.
- Heartbeat updates the node's last-seen time but keeps `available=false` so the node cannot receive tasks before benchmark and scheduler gates exist.
- No task claim, execution, lease, recovery, external discovery, provider calls, or billing actions are implemented.
- Audit-event persistence and rate limiting are not implemented in this draft and are required before production release.

## Atomic lease claim — draft

- The migration defines `public.claim_compute_assignment_lease_v1` as a SECURITY INVOKER transaction function with execution granted only to `service_role`.
- It locks the canonical assignment row before evaluating node/task/ownership/lease state, serializing simultaneous claims for the same assignment.
- It accepts only an assignment already bound to the authenticated node; task type is restricted to known CPU/GPU test classes; a passing matching benchmark must be no older than seven days; the node must be READY and available; the ownership record must authorize the task class.
- Lease attempts are capped at three. Expired/failed leases rotate the verifier and increment the attempt count; active, completed, cancelled and exhausted leases are rejected.
- The RPC returns identifiers and bounded metadata only. It does not return task payloads or execute workloads.
- The RPC itself has not been executed against PostgreSQL; syntax and transactional behavior remain REQUIRES TEST.
- The node heartbeat still keeps `available=false`; therefore no node can pass the dispatchability gate until a separately reviewed benchmark and activation path is implemented.
- The staging security script asserts SECURITY INVOKER and service-role-only EXECUTE grants. It has not been run.
