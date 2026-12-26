# AIVAULT Compute Caller Inventory — Phase 1

Status: PARTIAL / SOURCE-VERIFIED SNAPSHOT. This inventory is not proof of deployed runtime behavior. It covers the checked-in `main` source files listed below. Missing paths and unindexed callers remain NOT VERIFIED.

Repository scope: `m9wmtcb782-arch/AIVAULT` only.
Inspection date: 2026-12-26.
Target PR: #492, branch `feature/autonomous-compute-core-phase1`.

## 1. Confirmed Coordinator contract in source

Source: `supabase/functions/aivault-compute-coordinator/index.ts`
Observed source blob: `86d18ec37f1413264bbf23ead1801d973d4c7599`.

The checked-in handler:
- Accepts POST JSON with a `type` discriminator; OPTIONS is handled and non-POST is rejected.
- Constructs a Supabase client with `SUPABASE_SERVICE_ROLE_KEY`.
- The visible handler contains no inbound JWT validation, node-token validation, or per-caller internal-secret check before dispatching actions.
- CORS allows origin `*`; allowed request headers are `authorization, apikey, content-type`. This is not authentication.
- Uses caller-supplied `nodeId` / `node_id` as the lookup or mutation key in several node/task operations.

| Action | Current source behavior | Migration risk |
|---|---|---|
| `node.register` | Upserts `compute_mesh_nodes` by caller-supplied node ID and caller-supplied status/capability fields. | A caller can claim an arbitrary node ID; do not switch without enrollment identity. |
| `node.heartbeat` | Updates a row selected by caller-supplied node ID; no node credential check is visible. | Spoofed heartbeat / status mutation risk. |
| `node.capability` | Routed to the same heartbeat handler. | Capability claims are not independently authenticated. |
| `task.create` | Validates task policy/type/model through `checkPoolTaskAccess` and writes a WAITING task. No caller identity check is visible in the handler. | Must distinguish trusted server producers from browser callers before enforcing auth. |
| `task.request` | Selects a registered node by supplied ID, claims a compatible WAITING task, and creates/returns an assignment. No node credential check is visible. | Node ID is not proof of identity; assignment claim must become node-bound. |
| `task.progress` | Updates assignment by supplied assignment ID, or task + node ID. Tensor path has an additional lease-generation check. | Generic path can be forged if caller can guess/obtain identifiers. |
| `task.result` / `task.completion` / `task.failure` | Looks up assignment by task + node ID (and optional assignment ID); verifies some GPU/NN results; no node credential check visible. | Result ownership must be authenticated, not just matched to supplied IDs. |
| `mesh.pool` / `mesh.status` | Returns node/pool status. | Public exposure / data minimization must be reviewed. |
| `mesh.evidence` | Returns task rows, assignment rows and up to 20 recent nodes; caller task ID is not bound to caller identity. | Cross-tenant / task metadata disclosure risk. |
| `pipeline.start` / `pipeline.status` | Calls tensor-pipeline helpers; no caller auth visible in this dispatcher. | Privileged route must be separately authorized. |
| `enterprise.status` / `enterprise.submit` | Status reports closed; submit is denied. | Preserve closed-by-default behavior. |

Important: these are source-level findings. External exploitability, deployed source equality, and production request behavior require separate runtime verification.

## 2. Confirmed browser callers

### A. `aivault-compute-nn-dispatch.html`

Source blob: `ffa7545135fee2ebb13b363d148ce0e99e2789d6`.

- Live mode sends `task.create` to Coordinator with no Authorization header.
- Live mode sends `mesh.evidence` with a task ID and no Authorization header.
- Local mode uses same-origin `AivaultNnDispatchBus`.
- This page explicitly guards against LLM/provider calls for this Stage (c) workflow.
- Migration requirement: task creation must move behind a trusted server-side producer identity; evidence must be scoped to the owner/authorized task and must not return unrelated nodes.

### B. `aivault-compute-nn-node.html`

Source file exists on `main`; its full call sequence must be extracted in a follow-up pass. The page is a browser node implementation. Do not assume it is authenticated or compatible with the proposed node-token protocol until the full script and actual requests are verified.

### C. `compute-mesh-worker-test.html`

Source file exists on `main`. Confirmed source behavior:
- Creates/persists a node ID in localStorage.
- Sends `node.register` and heartbeat directly to Coordinator with JSON content type and no Authorization header.
- Worker flow also requests tasks and reports progress/results; exact full route list must be extracted before migration.

### D. `compute-mesh-gpu-worker-v2-test.html`

Source blob: `76b0949dd4a821f20736142dcdb776bbb0502ad9`.

Confirmed source behavior:
- Persists a node ID in localStorage.
- Sends `node.register`, `node.heartbeat`, and `task.request` directly to Coordinator.
- Adds `x-aivault-compute-worker: webgpu-v2`; Coordinator CORS allow-headers in the checked-in source does not list this header.
- The custom header is not a credential and must not be treated as authentication.
- Migration requirement: issue a short-lived, in-memory browser session only after authenticated owner consent; do not store long-lived node tokens in localStorage.

### E. `compute-mesh-gpu-test.html`

The page exists on `main`; full script-level request inventory remains to be extracted. It is included in the next browser-worker review pass.

## 3. Server-side callers and function inventory — NOT VERIFIED

The following function names were identified in prior project investigation, but their current checked-in paths and deployed source were not independently re-fetched in this pass:
- `aivault-ai-bridge`
- `dark-star-compute`
- `technical-dark-star-live-voice-v2`
- `cognitive-engine`
- `technical-dark-star` (indirect Bridge caller)

A guessed path under `supabase/functions/<name>/index.ts` did not resolve for several of these names. This is not evidence that the functions do not exist; the actual repository path or deployment-only source needs to be located. Do not change their routes or authentication until their source and caller contracts are reconciled.

## 4. Safe migration matrix

| Caller class | Target credential | First migration step | Do not do yet |
|---|---|---|---|
| Signed-in human owner UI | Validated Supabase user JWT | Owner-scoped consent / revoke endpoints | Do not let body booleans represent approval. |
| Browser compute worker | Short-lived node session issued after owner consent | Migrate one test worker; keep session in memory | Do not put durable node token in localStorage or URL. |
| Headless/self-hosted node | High-entropy node credential or proof-of-possession | Enroll one owner-controlled test node | Do not trust node ID, user-agent or custom public header. |
| Trusted backend producer | Dedicated service identity with least privilege | Identify each producer and assign route scopes | Do not reuse public shared literals as internal secrets. |
| Public visitor | No credential | Sanitized catalogue only, if approved | No task creation, node mutation, task evidence or privileged pipeline actions. |

## 5. Required route policy before implementation

1. Keep existing routes unchanged until all callers are found and regression tests exist.
2. Add new authenticated endpoints alongside legacy endpoints; never silently change the meaning of an existing route.
3. New node identity must be derived from verified credential/session, not request body.
4. Task creation must require a scoped backend producer identity or an authenticated owner policy.
5. Lease claim, heartbeat, completion, failure and checkpoint must validate token hash, assignment binding, node identity, expiry and retry policy.
6. `mesh.evidence` must be owner/task scoped and return only minimum required fields.
7. Public CORS configuration is not a security boundary; enforce authorization in the handler.
8. Preserve zero-spend: paid/trial/unknown resources remain ineligible unless separately and explicitly approved (default deny).
9. No legacy route is to be disabled until all known callers are migrated and runtime regression tests pass.

## 6. Remaining inventory work

- [ ] Locate actual repository paths / deployed snapshots for Bridge, dark-star-compute, Live Voice and cognitive-engine.
- [ ] Extract complete request/action lists from NN Node, Compute Mesh Worker, GPU test and NN Node pages.
- [ ] Search every checked-in HTML/JS/TS caller for the Coordinator URL and all action strings.
- [ ] Reconcile GitHub source against deployed Edge Function versions.
- [ ] Exercise allowed and denied requests in an isolated project with synthetic identities.
- [ ] Record a migration owner and rollback procedure per caller.

## 7. Release gate

This inventory is a documentation artifact only. It does not implement routes, rotate credentials, alter existing functions, apply SQL, change RLS, modify workflows, or deploy anything. PR #492 must remain draft until inventory completion, isolated SQL validation, negative authorization tests, and explicit release approval.
