# AIVAULT 2.0 — Phase 0 Architecture Baseline

**Date:** 2026-12-26  
**Repository:** `m9wmtcb782-arch/AIVAULT`  
**Supabase project:** `clcddygkaaqqtsbswgdf`  
**Baseline branch:** `main`  
**Baseline commit:** `68451e11cd83da90d76e39795b1a8f47e0f34a5f`  
**Status:** Read-only inventory; no production changes made.

## 1. Owner-approved target

AIVAULT is to evolve into a complete autonomous AI ecosystem using a hybrid compute model:
- owner-operated compute nodes as the primary execution capacity;
- free cloud services only as optional supporting/fallback infrastructure;
- existing Supabase remains the current system of record until a separately tested migration is approved;
- complete the shared core before integrating the digital-human experience.

## 2. Non-negotiable safety boundaries

- Work only in `m9wmtcb782-arch/AIVAULT` and Supabase project `clcddygkaaqqtsbswgdf`.
- Do not access or modify `NL13741619-commits/homework-helper`.
- Preserve Dark Star, Dawn Light, Tianheng, existing collaboration-pool roles, and current user-facing features.
- Never disable RLS.
- Never place provider keys, service-role keys, internal secrets, or owner codes in browser code, Git commits, logs, or this document.
- Do not introduce paid APIs, paid subscriptions, trials, or billing-dependent infrastructure.
- Do not merge broad historical PR batches. Review each change set and its deployment effects.
- Production database, deployed Edge Functions, Pages, and workflows remain unchanged during Phase 0.
- Every proposed production change requires a test plan, compatibility check, backup, and rollback plan.

## 3. Observed baseline

The following are point-in-time observations from read-only repository and Supabase inspection:
- Supabase reported 539 base tables across non-system schemas; 479 were in `public`.
- All 479 inspected public tables had RLS enabled. This does not establish that each policy is least-privilege or correct.
- Supabase reported 109 Edge Functions with ACTIVE status and 108 recorded migrations.
- The repository contains 63 files in `.github/workflows`; this is a file count, not a count of enabled or production-deploying workflows.
- The open-PR search returned up to 100 matching results. The exact total open-PR count is **NOT VERIFIED**.
- `main` was observed at commit `68451e11cd83da90d76e39795b1a8f47e0f34a5f`. GitHub reported branch protection disabled for `main` at inspection time.

### 3.1 Existing logical subsystems

Existing tables and deployed functions already cover:
- agent registry/runtime/session data;
- Compute Mesh nodes, tasks, and assignments;
- legacy browser compute nodes/tasks;
- model registry, model catalog, and providers;
- Dark Star voice sessions and digital-human records;
- AI Gateway and agent bridge services.

This is an integration and compatibility project, not a greenfield rewrite. Similar names do not prove interchangeable schemas. No table consolidation or deletion is approved.

### 3.2 Compute Mesh observations

At inspection time:
- `compute_mesh_nodes` contained 11 rows, all with stored status `READY`.
- The newest `last_seen` value was `2026-11-22T23:16:13.898+00:00`; none of the 11 rows had a heartbeat within the preceding two minutes.
- `compute_mesh_tasks` contained 56 rows: 46 COMPLETED, 7 WAITING, 1 RUNNING, 1 FAILED, and 1 QUEUED.
- Legacy `aivault_compute_nodes` and `aivault_compute_tasks` were observed empty in the same count query.

Interpretation: historical task completion exists, but current worker availability and genuine model-inference capacity are not established. Do not describe the pool as production-ready until a fresh worker heartbeat and an independently verified inference task succeed.

### 3.3 Security findings requiring remediation design

**P0 — Compute Coordinator caller authentication**
- Deployed `aivault-compute-coordinator` was version 64 with platform JWT verification disabled.
- The inspected request dispatcher routes node registration, heartbeat, task creation/request/progress/result, and mesh status/evidence requests without a common caller-authentication gate in the handler.
- Task/model allowlisting is present, but it is not a substitute for authenticating the caller.
- Treat as a high-priority authorization gap. Do not expand public worker/task operations until a compatible authentication design is implemented and tested.

**P0 — AI Gateway fail-open configuration path**
- Deployed `ai-gateway` was version 87 with platform JWT verification disabled.
- Its `checkInternalAuth` helper returns true when both `AI_GATEWAY_INTERNAL_SECRET` and `GATEWAY_INTERNAL_SECRET` are absent.
- Whether either secret is configured in production is **NOT VERIFIED**; secret values must not be retrieved or exposed for this audit.
- Change the design to fail closed for internal/service requests while separately supporting authenticated end-user requests. Preserve the existing client contract.

**P1 — Broad database policies**
- `agent_registry_auth_all` grants ALL to authenticated with unconditional USING/CHECK expressions.
- `aivault_private_pages_read` permits authenticated SELECT with an unconditional expression.
- The anonymous policy for private pages is restricted to the `agent-floor` slug.
- These policies need table-purpose and caller-flow review before any change. Do not revoke or narrow them blindly.

**P1 — Edge Function JWT settings**
- 49 of the 109 listed functions reported `verify_jwt=false`.
- This is a review queue, not a confirmed vulnerability count: some functions may implement custom authentication.
- Each function must be classified as public, end-user authenticated, agent-token authenticated, or internal service-to-service, with an explicit authorization test.

**P1 — Deployment governance**
- The workflow directory contains 63 workflow files and several independent deployment pathways.
- A single approved deployment entry point is the desired target, but workflow consolidation must preserve required function-specific deployments, manual safeguards, backup, and rollback.
- Do not delete or disable existing workflows until dependency and trigger mapping is complete.

## 4. Target architecture boundaries

1. **AIVAULT Core:** stable API contracts, tenant/user identity, agent identity, authorization, audit events, health status.
2. **Agent Registry:** canonical identity and capability metadata; preserve historical tables behind adapters until migration is proven.
3. **Agent Runtime:** heartbeats, sessions, task state, leases, retries, approvals, and result verification.
4. **Model Gateway:** provider/model capability registry, routing, zero-spend allowlist, timeout, circuit-breaker, and request tracing.
5. **Compute Mesh:** authenticated node registration, short-lived node credentials, heartbeat expiry, task leases, bounded payloads, signed/validated results, and resource safety limits.
6. **Data Core:** Supabase remains authoritative initially; local PostgreSQL and vector/file replication are later opt-in, tested, and reversible.
7. **Digital Human Engine:** consume stable Gateway/Runtime APIs for speech, streaming, expression, viseme, and gesture; do not couple rendering directly to provider credentials.
8. **Security and Observability:** least-privilege RLS, explicit function auth classes, append-only audit trail, health metrics, and cost guardrails.

## 5. Phase 1 implementation sequence

### Phase 1A — Security contracts first
- Define auth classes for each externally reachable Edge Function.
- Design worker enrollment, per-node credential rotation/revocation, heartbeat authorization, and task lease binding.
- Make internal Gateway calls fail closed when the service secret is missing.
- Define an end-user auth path that does not rely on the internal shared secret.
- Review broad RLS policies by actual UI/API call path.
- Add negative tests: anonymous request, wrong token, expired/revoked token, cross-agent task result, and unauthorized registry/page access.

### Phase 1B — Compatibility contracts
- Document existing table ownership and API request/response contracts.
- Select canonical logical interfaces without renaming/dropping existing tables.
- Add adapters and read-only comparison tests before changing writes.
- Define a migration/rollback matrix for every data contract.

### Phase 1C — Compute Mesh proof
- Bring one owner-controlled worker online and verify heartbeat expiry/recovery.
- Run a bounded deterministic CPU benchmark.
- Run a first-party model inference only after the model artifact, license, checksum, memory requirement, and zero-cost status are verified.
- Verify assignment lease, result validation, retry, failure, and cancellation.
- Only then scale to additional nodes.

### Phase 1D — Deployment governance
- Inventory every workflow's trigger, secrets usage (names only), target, and rollback behavior.
- Design one governed deployment entry point with explicit target selection and approvals.
- Keep current workflows untouched until the replacement passes staging tests.

## 6. Acceptance gates

No phase is accepted based only on ACTIVE status or successful deployment.
- Auth: unauthorized and cross-tenant negative tests pass.
- Compute: fresh heartbeat, actual execution, verified output, lease expiry, retry, and cancellation pass.
- Gateway: missing internal secret fails closed; valid end-user flow remains functional; zero-spend restrictions remain enforced.
- Data: RLS remains enabled; backup restore is demonstrated; no unapproved schema/data deletion.
- Compatibility: existing Dark Star, Dawn Light, Tianheng, collaboration-pool, and homepage flows pass regression tests.
- Deployment: staging succeeds, production change is owner-approved, rollback is tested.
- Cost: no paid endpoint or billing path is enabled.

## 7. Explicitly not done in Phase 0

- No production SQL/DDL/DML changes.
- No RLS policy changes.
- No Edge Function redeployments.
- No workflow deletion, disablement, or consolidation.
- No PR merges or mass rebases.
- No private page HTML replacement.
- No secret retrieval or exposure.
- No changes to the second-base repository.

## 8. Next action

Begin Phase 1A in an isolated development branch. First prepare a narrowly scoped patch and tests for Compute Coordinator authentication and Gateway fail-closed behavior. Review its diff and regression plan before any production deployment. Keep the current deployed services untouched until explicit verification is complete.


### 3.5 Compute Mesh browser compatibility finding

The current Supabase private page `compute-mesh` calls the coordinator through a browser transport whose HTTP request sends only a JSON content-type header; no Authorization or internal-service header was found in the inspected transport snippet. The page also uses a WebSocket path for some operations.

Consequently, simply adding a mandatory shared-secret header to the existing browser page would break the current worker UI and would expose a service credential if implemented in browser code. The safe migration must instead introduce a node-enrollment flow that issues a short-lived, scoped node credential after owner/user authorization, bind task leases and results to that node identity, and separately keep public pool status read-only. Existing browser clients must be migrated and regression-tested before enforcing the new gate. Do not put a service-role key or shared internal secret in the page.


### 3.6 Deployed-source drift — deployment blocker

A direct source comparison found that the currently deployed Edge Function source is not byte-identical to the corresponding `main` branch source:
- `aivault-compute-coordinator`: deployed 506 lines / 27,552 characters; repository `main` 503 lines / 27,121 characters. The deployed import path includes CPU worker verification helpers not present in the corresponding repository import line.
- `ai-gateway`: deployed 7,093 lines / 162,944 characters; repository `main` 6,986 lines / 156,438 characters. The deployed source contains additional zero-spend/provider gating and other logic not present at the same location in `main`.
- The deployed `aivault-ai-bridge` function has no matching `supabase/functions/aivault-ai-bridge/index.ts` file at that path on `main`.

This is a **deployment blocker** for direct source edits or redeployment from `main`: doing so could overwrite live-only behavior. Before changing these functions, export and reconcile the deployed source into version control, compare all dependent modules and environment-variable *names* (never values), then add regression tests. Do not deploy repository `main` versions over the live functions until reconciliation is complete.
