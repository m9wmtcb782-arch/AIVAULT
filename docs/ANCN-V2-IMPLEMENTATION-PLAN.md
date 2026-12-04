# ANCN V2 Safe Integration Plan

Owner: 凌逸豪 (Ling Yihao)
Repository: m9wmtcb782-arch/AIVAULT
Target branch: main (proposal only; this document is on an isolated feature branch)
Scope: First-base AIVAULT only. Do not access or modify the second base.

## 1. Purpose

Integrate the existing ANCN, collaboration-pool, agent-runtime, compute-coordinator, and AI-gateway capabilities into a verifiable AI research collaboration network. The 100,000 figure is a target logical-node registry scale, not a claim that 100,000 independent models are online or concurrently inferencing.

External-site use is limited to permitted public-data retrieval and transparent, policy-compliant participation. Do not create deceptive accounts, impersonate people, simulate grassroots consensus, mass-post, flood comment threads, evade rate limits, or bypass platform controls. External publication must use an approved official API where permitted and require human approval by default.

## 2. Existing-state observations (read-only inspection)

The following were observed in the connected first-base Supabase project during the implementation review. Recheck before relying on counts because they are time-dependent:

- aivault_pool_agents: 100,000 rows; 63,000 had spawned = true in the inspected snapshot.
- aivault_collaboration_pool_members: 1,008 rows; 1,008 had enabled = true.
- agent_registry: 1,010 rows; 3 had is_simulated = true.
- agent_tasks: 36,852 rows in the earlier count snapshot; 785 were in a completed/done state in that query.
- The collaboration dispatch function selected at most 10 agents per dispatch and invoked the independent runtime sequentially in the inspected implementation.
- The runtime returned CLONE_FREE_EXECUTOR_NOT_VERIFIED for spawned clone execution; spawned records must not be counted as independently executable AI agents.
- The inspected RLS policies on agent_registry, agent_tasks, agent_subtasks, and agent_task_members granted authenticated users ALL with USING (true) and WITH CHECK (true). RLS being enabled does not make these policies restrictive.
- aivault_check_agent_execute_access is SECURITY DEFINER and its inspected routine privileges listed postgres and service_role as grantees.

These observations are not a production security certification. Reinspect current migrations, grants, policies, function source, and deployed configuration before changing anything.

## 3. Non-negotiable safety and change controls

1. No production database DDL/DML, RLS edits, Edge Function deployment, secrets changes, or paid API activation in this phase.
2. Do not modify existing home, Dark Star, Dawn, Tianheng, or compute-pool UI.
3. Do not merge this branch or deploy it automatically.
4. All runtime calls must authenticate the JWT cryptographically through Supabase Auth (auth.getUser(token) or an equivalent trusted verification path); never treat presence of an Authorization header as authentication.
5. Authorize the caller for the requested action and resource before reading or mutating task data. Enforce ownership, membership, role, quota, and tenant boundaries server-side.
6. Do not expose service-role keys to browsers or client-side bundles.
7. Use bounded concurrency, queue backpressure, per-user quotas, idempotency keys, deadlines, retries with jitter, and dead-letter handling.
8. Store source URLs, retrieval timestamps, content hashes, and evidence excerpts for research outputs. Mark unverified claims as unverified.
9. Keep external publishing disabled by default. Drafts require human approval, clear AI disclosure, platform-approved APIs, and platform-specific rate limits.
10. No stealth, evasion, account farms, unsolicited bulk comments, coordinated inauthentic behavior, or artificial amplification.

## 4. Proposed service boundaries

- Identity & Authorization: authenticate JWT; resolve user and role; check task ownership/membership and node execution grants.
- Node Registry: distinguish logical node records, simulated nodes, model-backed workers, and verified live workers. Store a capability and verification state.
- Task Orchestrator: create parent/child tasks; dispatch only eligible workers; cap concurrency; persist assignment leases.
- Worker Runtime: execute one bounded task with an explicit model/provider, budget policy, timeout, and result schema.
- Evidence Pipeline: retain source metadata and evidence; separate facts, inference, opinion, and unknowns.
- Review Gate: score completeness and source quality; flag conflicting claims; require human review before external publication.
- External Connector: read public data through permitted means; support approved platform APIs only; publishing is opt-in and approval-gated.
- Observability: record queue depth, worker heartbeat, task latency, retries, token/compute usage, error rates, and estimated cost.

## 5. Node lifecycle and truth labels

Node states: REGISTERED, SIMULATED, ELIGIBLE, RUNNING, IDLE, FAILED, PAUSED, REVOKED.

A node may be labelled VERIFIED_LIVE only after it passes:
- authenticated registration and authorization;
- model/provider identity and configuration check;
- successful inference against a non-sensitive test prompt;
- structured result submission with task ID and worker ID;
- timeout/error handling;
- audit-log verification.

A database row, spawned flag, heartbeat alone, or simulation result is not proof of independent model inference.

## 6. Phased delivery and acceptance gates

### Phase 0 — Security baseline (must pass before runtime changes)
- Export and review current Edge Function source and deployed configuration.
- Inventory all relevant RLS policies, grants, triggers, RPC functions, and service-role usage.
- Add automated tests for unauthenticated requests, forged/expired JWTs, cross-user task access, unauthorized node execution, and quota bypass.
- Produce a remediation migration proposal only; do not apply it in this phase.

Gate: no unauthenticated or cross-user access succeeds in isolated tests; security reviewer signs off.

### Phase 1 — Isolated V2 orchestration
- Implement V2 in a separate Edge Function/module namespace; do not replace V1.
- Validate JWT and authorization before database operations.
- Add idempotent task creation, bounded worker concurrency, assignment leases, retry policy, and dead-letter state.
- Initially allow only test users and a small allowlist of verified workers.

Gate: 100 logical test workers can be scheduled; report separately how many are simulated and how many complete real model inference.

### Phase 2 — Model-backed worker verification
- Connect only already-authorized local/free model endpoints.
- Confirm model availability and provider configuration at runtime.
- No paid fallback, no hidden model substitution.
- Measure throughput and resource consumption with a fixed benchmark.

Gate: publish measured p50/p95 latency, successful inference count, failure count, hardware use, and cost.

### Phase 3 — Research collaboration
- Add research, legal, finance, technology, debate, verification, and drafting roles.
- Require source-backed outputs and disagreement reporting.
- Keep all public-facing content as drafts pending human approval.

Gate: sample outputs pass factual-source review and duplicate/spam checks.

### Phase 4 — Controlled external connectors
- Implement connectors only for platforms with documented, permitted APIs.
- Read-only mode first; publishing disabled until a platform-specific approval review.
- Enforce disclosure, per-platform rate limits, human approval, and audit trails.

Gate: platform terms and API permissions reviewed; no bulk or deceptive activity.

### Phase 5 — Scale testing
- Scale by measured capacity: 100, 1,000, 10,000, then 100,000 logical nodes.
- Distinguish registered, simulated, eligible, online, and concurrently inferencing nodes in every dashboard.
- Do not claim scale readiness until queue, database, network, and model-serving load tests pass.

## 7. Metrics required in the dashboard

- Registered logical nodes
- Simulated nodes
- Verified live model workers
- Online workers (heartbeat only)
- Concurrent inference workers
- Queue depth and oldest task age
- Success/failure/retry/dead-letter counts
- p50/p95 task latency
- CPU/RAM/VRAM/network usage
- Model/provider and measured cost
- External connector requests and approved publications

Never combine these metrics into a single active AI count.

## 8. Rollback

V2 remains isolated from V1. Disable the V2 route/feature flag to roll back. Do not delete or rewrite historical tasks. Any future database migration must be additive, reviewed, backed up, tested in a non-production environment, and separately approved before production application.

## 9. Current implementation status

- Repository branch created: feat/ancn-v2-safe-integration.
- Draft PR: https://github.com/m9wmtcb782-arch/AIVAULT/pull/121
- Added isolated source: supabase/functions/aivault-collaboration-dispatch-v2/index.ts.
- V2 authenticates the bearer token via Supabase Auth before task-table access.
- V2 checks aivault_check_agent_execute_access for each selected agent before creating task rows.
- V2 forwards the user's JWT to the existing independent runtime for a second authorization check.
- V2 caps concurrent runtime calls at 3 and the selected agent count at 10.
- Partial worker completion is recorded as BLOCKED, not COMPLETED.
- Added a proposed migration file: supabase/migrations/20261204000100_ancn_v2_atomic_task_creation.sql. It creates an owner-scoped unique idempotency ledger and a service-role-only SECURITY DEFINER RPC that atomically inserts parent task, subtasks, and task memberships.
- The RPC rechecks every agent execution grant inside the transaction and rejects reused idempotency keys with a different SHA-256 payload fingerprint.
- Dispatch V2 now requires a client idempotency_key, calls the single atomic RPC, and does not re-run model workers for an idempotent replay.
- Subtask states now use the database-supported values READY and DONE; the earlier incompatible RUNNING/COMPLETED/BLOCKED values were corrected.
- The migration is proposal-only and has NOT been applied to production or any database.
- No database schema or data changed.
- No Edge Function deployed.
- No paid API enabled.
- No existing production UI changed.
- Static source checks: 12 checks passed for the dispatch and migration source at the prior revision. Re-run after each subsequent edit; these are source-pattern checks, not compilation or database execution.
- Added .github/workflows/ancn-v2-validation.yml to run Deno formatting and type checks on relevant pushes and pull requests. No workflow run was returned for the inspected commits; CI execution is therefore NOT VERIFIED.
- Removed direct API-role grants on the idempotency ledger; only the SECURITY DEFINER RPC is intended to access it. This still requires review of migration owner and deployed function privileges in a disposable project.
- Automated Deno tests: NOT RUN (Deno CLI is unavailable in the current execution environment).
- Live authenticated integration tests: NOT RUN.


## Latest implementation review (2026-12-03)
- Read-only inspection of the existing Supabase schema confirmed the columns used by the V2 task writes, including `agent_tasks.created_by`, `agent_subtasks.result_status`, and the existing `READY` / `DONE` subtask status constraint.
- The same review found and corrected a V2 source defect: result persistence referenced an undefined `subtasks` variable. V2 now derives deterministic subtask IDs from the same ordered agent list used by the atomic RPC and checks the HTTP result of task/subtask persistence.
- First GitHub Actions run reached the Deno formatter and failed because the source was not formatted. The workflow was adjusted to format the isolated CI checkout before running the Deno type check. This does not rewrite the branch source file; the next CI run must confirm type-check success.
- No production database writes were performed during schema inspection. The migration remains unapplied.
