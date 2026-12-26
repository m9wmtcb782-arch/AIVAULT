# AIVAULT Phase 1A — Compute Mesh and Gateway Authentication Contract

**Date:** 2026-12-26  
**Scope:** Design and test contract only; no production changes.  
**Repository:** `m9wmtcb782-arch/AIVAULT`  
**Supabase project:** `clcddygkaaqqtsbswgdf`

## 1. Executive finding

The deployed `aivault-compute-coordinator` currently uses the Supabase service-role key internally and has no common caller-authentication gate in its request dispatcher. It trusts request-body `nodeId` / `node_id` values for registration, heartbeat, task request, progress, and result operations. The platform JWT verification setting is disabled.

This is a confirmed authorization design gap. A caller able to reach the endpoint can attempt to register or impersonate a node, create tasks, claim work, and submit progress/results. Existing task allowlists and tensor-stage lease checks are useful integrity controls for selected task types, but do not authenticate the caller across all routes.

The deployed `ai-gateway` also has a confirmed fail-open branch: if both `AI_GATEWAY_INTERNAL_SECRET` and `GATEWAY_INTERNAL_SECRET` are absent, its internal authorization helper allows POST execution. Whether either secret is configured in production is **NOT VERIFIED**.

## 2. Current Compute Coordinator route inventory

| Route | Current observed behavior | Proposed authorization class |
|---|---|---|
| `node.register` | Upserts a node using caller-supplied node ID and reported capabilities | Owner-approved enrollment only |
| `node.heartbeat` | Updates a node selected by caller-supplied node ID | Scoped node credential |
| `node.capability` | Shares heartbeat handler | Scoped node credential |
| `task.create` | Creates a task after model/task allowlist checks | Owner or trusted agent/service identity |
| `task.request` | Claims a WAITING task using caller-supplied node ID | Scoped node credential; server derives node ID from credential |
| `task.progress` | Updates assignment using caller-supplied task/node/assignment IDs | Scoped node credential plus active assignment lease |
| `task.result` / `task.completion` | Writes assignment result using caller-supplied task/node IDs | Scoped node credential plus active assignment lease |
| `task.failure` | Shares task-result handler | Scoped node credential plus active assignment lease |
| `pipeline.start` | Starts server-side tensor pipeline | Owner/trusted scheduler only |
| `pipeline.status` | Reads pipeline state | Owner/trusted scheduler; public status only if separately sanitized |
| `mesh.pool` | Returns worker/pool information | Public read-only only after field minimization |
| `mesh.status` | Returns mesh status | Public read-only only after field minimization |
| `mesh.evidence` | Returns task, assignment, and node records | Owner/trusted auditor only |
| `enterprise.status` | Reports rental access closed | Public read-only |
| `enterprise.submit` | Explicitly returns rental-disabled response | Keep closed; no public submission processing |

OPTIONS/CORS preflight remains unauthenticated. It must never perform database mutations.

## 3. Required credential model

### 3.1 Node enrollment

- A node cannot self-enroll merely by choosing a new `node_id`.
- Enrollment must be initiated by an authenticated AIVAULT owner/operator or a separately approved enrollment workflow.
- The enrollment authorization source is **NOT VERIFIED** and must be identified from existing first-base identity/role code before implementation. Do not invent a new owner allowlist or treat arbitrary `user_metadata` as authoritative.
- On approval, the server generates a cryptographically random, high-entropy node credential.
- Return the credential only once to the enrolling operator/worker. Never store plaintext in a table, browser local storage, logs, telemetry, HTML, GitHub, or task payloads.
- Persist only a SHA-256 hash (or stronger password-style keyed hash if a reviewed design requires it), node identity, scopes, issuer, creation time, expiry, revocation time, and last-used timestamp.
- Credential rows must have RLS enabled and no direct anon/authenticated read/write policy. Only the trusted server-side function/service path may access them.
- Support immediate revocation and rotation. Expired or revoked credentials are rejected.

### 3.2 Node request authentication

- Use the standard `Authorization: Bearer <node-credential>` header; never send a service-role key or shared internal secret to a browser worker.
- Hash the presented credential in the Edge Function and compare it to the stored hash.
- Resolve the node identity from the credential record. Ignore any body-provided node ID for authorization; if one is present and differs, reject with 403.
- Scope the credential to only node operations required by that node.
- Rate-limit repeated invalid credentials and avoid logging the credential or full Authorization header.
- Keep public pool status read-only and return only fields safe for anonymous viewing.

### 3.3 Assignment and result binding

- A node may request only tasks compatible with its server-registered capabilities.
- Every assignment must be bound to the authenticated node identity.
- Add a server-generated, short-lived lease generation/token and expiry to all task types, not only tensor pipeline tasks.
- Progress, completion, and failure must prove: authenticated node matches assignment node; assignment is active; task is not expired/cancelled; lease generation matches; lease has not expired.
- A task result from another node, an expired lease, a revoked node credential, or a completed/cancelled assignment must be rejected.
- Repeated result submissions must be idempotent and must not overwrite a previously verified result.
- Keep existing model/task allowlists, CPU/GPU result verifiers, and tensor pipeline checks. Authentication supplements rather than replaces them.

## 4. Database change proposal — NOT APPLIED

A dedicated credential table is preferable to placing token material in `compute_mesh_nodes` or reusing unrelated user credential tables.

Proposed logical fields for a new `compute_mesh_node_credentials` table:
- `id` UUID primary key
- `node_id` text, foreign key or validated reference to `compute_mesh_nodes(node_id)`
- `token_hash` text, unique, not null
- `scopes` text array, not null
- `created_by` UUID, nullable only for a separately approved bootstrap workflow
- `created_at`, `expires_at`, `revoked_at`, `last_used_at` timestamps
- optional non-secret `label` and `credential_version`

Proposed assignment lease fields (or a separate lease table after constraint review):
- `lease_generation` UUID
- `lease_expires_at` timestamptz
- `lease_issued_at` timestamptz
- optionally `lease_attempt` integer

Before writing migration SQL:
1. Inspect existing foreign keys, unique constraints, indexes, grants, RLS policies, and all assignment writers.
2. Confirm whether a suitable existing credential or lease table already exists outside the initially queried name patterns.
3. Check for triggers/functions that update task and assignment state.
4. Prepare a forward migration and exact rollback.
5. Prove rollback on a disposable/staging database.
6. Keep RLS enabled; do not add broad authenticated policies.

No SQL has been applied.

## 5. AI Gateway fail-closed contract

### Current observed behavior

- Deployed helper reads `AI_GATEWAY_INTERNAL_SECRET`, falling back to `GATEWAY_INTERNAL_SECRET`.
- If both are missing, the helper returns true.
- If configured, it accepts either `x-aivault-internal` or a Bearer token matching the shared secret.
- The helper is applied to POST requests.
- GET health/info responses are handled before the POST authorization check and expose version, capabilities, provider-pool summary, and defaults.

### Required behavior

- Missing internal secret must fail closed for internal POST execution (prefer a clear 503 configuration error, not an ambiguous 401).
- Wrong/missing internal credential must return 401.
- Use one canonical secret name after inventorying all callers; retain a temporary compatibility alias only during a controlled migration.
- Compare credentials without logging or reflecting them.
- Never ship the internal secret to browser code, mobile clients, public HTML, or worker nodes.
- Identify and migrate every internal caller before changing the gate.
- Keep health endpoint public only if its response is reduced to non-sensitive liveness/version information. Provider configuration, capability inventory, and internal defaults should not be disclosed publicly.
- If end-user chat needs direct access, create a distinct user-authenticated path using Supabase Auth/JWT and user/agent authorization. Do not silently treat every signed-in user as an internal service.

## 6. Caller migration inventory — NOT VERIFIED

Before implementation, enumerate all production callers of:
- `aivault-compute-coordinator`
- `ai-gateway`

Search both GitHub source and Supabase private-page HTML/functions. Classify each caller as browser end-user, browser worker, trusted Edge Function, scheduled job, or operator tool. For each caller, record whether it currently sends a Supabase JWT, service credential, node identity, or no credential.

Do not enable the new mandatory gate until every caller has a compatible migration path. Browser worker authentication must use node-scoped credentials; shared service secrets must remain server-side.

## 7. Negative and regression tests

### Compute Coordinator

1. Anonymous `node.register` rejected.
2. Authenticated non-owner enrollment rejected.
3. Approved enrollment returns a credential once; plaintext is never persisted.
4. Invalid, expired, revoked, or malformed node credential rejected.
5. Valid node credential cannot heartbeat another node.
6. Body node ID cannot override credential-bound node ID.
7. Node A cannot claim or report Node B's assignment.
8. Progress/result without active assignment lease rejected.
9. Expired lease, stale generation, cancelled task, and replayed result rejected.
10. Valid worker can register only after approval, heartbeat, claim an eligible task, report progress, and submit a verifiable result.
11. Public pool/status endpoints expose no credential hashes, task payload secrets, private user data, or internal evidence.
12. Existing CPU/GPU/tensor verification and task allowlist tests remain green.

### AI Gateway

1. Both secret variables absent: POST fails closed with configuration error.
2. Canonical secret configured: valid internal request succeeds.
3. Wrong or missing secret: POST returns 401.
4. Secret never appears in response, logs, or client bundle.
5. Every internal caller is migrated and regression-tested.
6. Public GET health contains only approved non-sensitive liveness fields.
7. Existing zero-spend/provider allowlist and model fallback behavior remains unchanged.
8. User-facing chat flow remains functional through its separately authenticated path.

### Cross-system regression

- Dark Star, Dawn Light, Tianheng, collaboration-pool roles, and homepage behavior unchanged.
- No RLS disabled or broadened.
- No second-base repository changes.
- No paid API/provider path enabled.
- Existing public page behavior is preserved except for intentionally blocked unauthorized operations.

## 8. Implementation gates

**Gate A — Source reconciliation:** deployed function files and dependencies reconciled with version control; no live-only behavior discarded.

**Gate B — Caller inventory:** all current clients and service callers mapped; owner enrollment authority verified.

**Gate C — Staging migration:** schema migration and rollback tested; RLS and grants reviewed.

**Gate D — Staging function tests:** all negative and positive tests pass, including current browser-worker compatibility.

**Gate E — Owner approval:** explicit production deployment approval after reviewing exact diff, migration, test evidence, and rollback.

Until all gates pass, do not deploy or change production auth settings.

## 9. Current status

- Deployed Compute Coordinator missing common caller-auth gate: **CONFIRMED**.
- Request-body node identity used by mutation routes: **CONFIRMED**.
- Existing scoped node credential system: **NOT FOUND in the inspected tables/source; broader inventory still required**.
- Gateway missing-secret fail-open code path: **CONFIRMED**.
- Gateway secrets currently configured in production: **NOT VERIFIED**.
- Gateway internal callers fully inventoried: **NOT VERIFIED**.
- Enrollment owner/administrator identity source: **NOT VERIFIED**.
- Production schema/function changes: **NOT APPLIED**.


## 10. First-pass deployed caller inventory

The following deployed functions were inspected directly. This is a first-pass list, not a complete call graph.

| Caller | Target | Observed credential behavior | Migration consequence |
|---|---|---|---|
| `aivault-agent-collaboration-chat` v27 | `ai-gateway` | Reads the Gateway secret; adds `x-aivault-internal` only when configured; otherwise sends no internal credential | Must fail closed locally when secret is missing; confirm secret-name alignment before rollout |
| `technical-dark-star-autonomous-loop` v35 | `ai-gateway` | Adds Bearer internal secret only when an env secret is present | Must fail closed locally and use the canonical secret |
| `technical-dark-star` v72 | `ai-gateway`, `aivault-compute-coordinator` | Adds internal headers only when one of several secret env names is configured | Inventory exact operations and migrate both paths |
| `aivault-autonomous-executor` v52 | `ai-gateway` | POST request shown without an internal credential header | Likely incompatible with a mandatory Gateway secret; confirm runtime call path and migrate |
| `aivault-mainland-gateway` v32 | `ai-gateway` | Forwards incoming request headers; does not add a server-side internal credential in the inspected entry path | Browser callers cannot be given the internal secret; needs a distinct user-authenticated Gateway route or a server-side trusted handoff |
| `aivault-agent-collaboration-chat` v27 | Supabase REST | Uses service-role credentials server-side for its database operations | Keep service key server-side; do not reuse as a browser worker token |
| `aivault-ai-bridge` v37 | `aivault-compute-coordinator` | Coordinator helper adds an internal header only if one of its server-side secret variables is configured; bridge's own internal-auth helper rejects when all its internal secret variables are absent | Bridge service authentication and node authentication are separate controls |
| `technical-dark-star-live-voice-v2` v45 | `aivault-compute-coordinator` | Sends a fixed literal value in `x-aivault-internal` when creating a task | This is not a verified secret and must not be accepted as a credential; migrate this caller to a server-side agent/service identity |
| `technical-dark-star-autonomous-loop` v35 | `ai-gateway` | Uses its own optional secret environment lookup | Confirm the actual configured environment names without exposing values |
| `aivault-autonomous-core` v52 | `ai-gateway` | Function source references Gateway through its tool/operation dispatch | Inspect its exact dispatch path and auth behavior before rollout |
| `aivault-autonomous-runner` v49 | `ai-gateway` | Function source references the Gateway tool | Inspect its exact dispatch path and auth behavior before rollout |

### Consequences

1. The Gateway cannot be changed to require the shared internal secret until the autonomous executor and mainland-gateway paths have been migrated or explicitly retired through a reviewed product decision.
2. A browser request must never receive the internal Gateway secret. User chat needs a separate JWT-authenticated entry point that authorizes the user's agent/tenant and then calls the internal Gateway from the server.
3. The hard-coded header literal in the live-voice-v2 caller is not proof of authentication and must not be elevated into a credential. It should be removed during the caller migration.
4. The Coordinator currently accepts the live-voice-v2 task-create call because its request dispatcher has no common authentication gate. That route must be protected before enabling external worker operations.
5. The list above does not prove which callers are currently exercised in production. Runtime invocation logs and full source call graphs are still required; this caller inventory remains **PARTIAL**.

## 11. Updated implementation order

1. Preserve/export all deployed source files and dependencies; reconcile them with GitHub before changing code.
2. Complete the caller graph for Gateway and Coordinator, including browser/private-page clients and indirect function invocations.
3. Introduce server-side caller classes: user JWT, trusted agent/service, and node credential. Do not conflate these classes.
4. Migrate internal Gateway callers to a server-side helper that fails closed if its secret is absent.
5. Add a distinct user-authenticated Gateway entry path; do not expose the internal secret to clients.
6. Add node enrollment and node-scoped credentials to Compute Coordinator; bind all worker mutations to the credential-derived node ID.
7. Migrate live-voice-v2 and other coordinator callers away from the fixed literal header.
8. Run positive and negative tests in staging before changing production function auth settings.


## 12. Existing owner identity source — schema confirmed, authorization semantics partly unverified

A first-base owner identity subsystem already exists:
- Table: `public.owner_identities`.
- RLS is enabled.
- No direct RLS policies were returned for this table during inspection, so ordinary anon/authenticated direct access is not established.
- The table has a unique `user_id`, `status` values constrained to `NOT_CREATED`, `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, or `REVOKED`, and a `highest_privilege` flag.
- It also contains action flags such as `can_approve_actions`, `can_manage_other_users`, `owner_verification_required`, and `reauthentication_required`.

The deployed `aivault-identity-gateway` v31 validates a Supabase Bearer session by calling `/auth/v1/user`, then reads `owner_identities` server-side by the authenticated user ID. It currently exposes an identity-state read operation; the inspected implementation does not provide a node-enrollment approval operation and does not itself enforce an authorization decision for Compute Mesh.

### Proposed reuse — subject to verification

Do not create a second owner registry or rely on `AIVAULT_OWNER_CODE` / `AIVAULT_JOIN_CODE` as a substitute for authenticated owner identity.

For node enrollment, the candidate authorization check should:
1. Validate the Supabase user session server-side.
2. Read the matching `owner_identities` row by the validated user ID using a server-only path.
3. Require `status = 'ACTIVE'`, `highest_privilege = true`, and `can_approve_actions = true`.
4. Reject if `owner_verification_required` or `reauthentication_required` is true.
5. Confirm the product's intended meaning of `session_bound` and recent verification before relying on either.
6. Record the approving owner ID and approval event in an audit record.

Whether `biometric_bound`, face, voice, or liveness verification is required for this specific operation is **NOT VERIFIED**. Do not impose or bypass biometric requirements until the existing identity policy is reviewed. Do not expose biometric values or raw verification material in this workflow.

No owner identity record was read for an individual user, no owner flags were changed, and no enrollment was issued.


## 12. Owner/operator authority source review

A read-only inspection of the existing candidate identity tables did not identify a safe owner/operator authorization source:

- `public.owner_identities` has RLS enabled but no table policies. It currently contains one `PENDING_VERIFICATION` row and zero `ACTIVE` rows. Its privilege flags therefore do not currently establish an active owner authority.
- `public.profiles` currently has no rows. Its RLS policies allow an authenticated user to update their own profile row where `id = auth.uid()`; the policy does not restrict updates to non-privilege columns. Therefore `profiles.role` must not be treated as an authoritative privilege claim unless column-level grants, trusted server-side writes, and all client update paths are corrected and tested.
- The inspected public-schema database functions did not reference `owner_identities`. The deployed `aivault-identity-gateway` uses a server-side internal credential gate, but this alone does not establish which authenticated human is the authorized owner/operator.

**Conclusion:** owner/operator authority is **NOT VERIFIED**. Do not bootstrap an owner by selecting the first user, trusting client-editable `profiles.role`, trusting user metadata, or treating a pending biometric identity as verified. Identify an existing, independently controlled owner binding (for example a reviewed server-side owner user ID setting with an explicit rotation/recovery process) before implementing enrollment or administrative actions. Do not add a new hard-coded user ID or widen RLS as a shortcut.

## 13. Additional security review item

The `profiles_update_own` policy currently checks only that the row ID equals `auth.uid()`; it does not constrain which columns a user may update. Since `role` is a column in this table, this policy is not sufficient to protect a role field from self-assignment if clients have table UPDATE privileges. This finding requires a separate, impact-reviewed migration plan and regression tests; **no policy or grant has been changed**.


### 12.1 Supabase Auth trusted-claim candidate discovered

A read-only aggregate of `auth.users` found exactly one account with `raw_app_meta_data.role = 'owner'`; the other four accounts have no `app_metadata.role` claim. No account identifiers or email addresses were copied into this report.

Supabase's current User Management documentation states that users can edit `user_metadata`, but cannot edit `app_metadata`; trusted server-side administration is required to set `app_metadata`. This makes the existing owner claim a **promising candidate** for the owner binding, unlike `profiles.role` or `user_metadata.role`.

However:
- The deployed functions inspected so far do not check `app_metadata.role` for owner authorization.
- The account-to-human ownership mapping and the original trusted process that assigned the claim have not been independently verified.
- No production auth path currently relies on this claim as a common policy.

**Status:** candidate owner claim **FOUND**, authoritative owner binding **NOT VERIFIED**. Before adopting it, confirm that the single owner-claim account is the intended AIVAULT owner, inspect how the claim is provisioned/rotated, and add server-side JWT claim verification tests. Never accept the same value from `user_metadata` or a client-supplied request body.

Reference: [Supabase User Management — Adding and retrieving user metadata](https://supabase.com/docs/guides/auth/managing-user-data).


## 13. Expanded caller inventory — anonymous paths and user-authenticated paths

A further read-only inspection found more callers and clarified that not all Gateway traffic is server-to-server.

### Anonymous entry points that currently reach Gateway

| Function | Version / platform JWT | Observed handler behavior | Risk |
|---|---|---|---|
| `aivault-mainland-gateway` | v32 / `verify_jwt=false` | No handler-level user authentication was found. It forwards incoming POST/GET headers to `ai-gateway`. | Anonymous callers can reach the Gateway relay when its fail-open path is active. |
| `dark-star-reading-report` | v58 / `verify_jwt=false` | No handler-level authentication was found in the request handler. It forwards incoming Authorization and apikey headers, which may be empty, to `ai-gateway`. | Anonymous callers can reach the Gateway when its fail-open path is active. |
| `technical-dark-star-autonomous-loop` | v35 / `verify_jwt=false` | POST `/` and `/run` accept a task without an authentication check in the inspected handler. The Gateway secret header is optional. | Anonymous callers may initiate autonomous model execution when the Gateway fail-open path is active. |

These are confirmed code/configuration paths, not proof that an attack has occurred. Do not disable these functions abruptly; first establish which UI, scheduled jobs, and internal agents depend on them, then add user/service authorization with regression tests.

### User-authenticated or server-authenticated callers with incompatible Gateway contracts

| Function | Version / platform JWT | Observed Gateway behavior | Migration |
|---|---|---|---|
| `aivault-independent-agent-runtime` | v31 / true | Validates a user Bearer session, then sends the configured internal secret if present; otherwise forwards the incoming user authorization or `x-aivault-internal` header. | Keep user JWT validation; server-side handoff must use internal credential. Do not forward arbitrary client-supplied internal headers. |
| `aivault-agent-evolution` | v26 / true | Sends incoming Authorization, or falls back to service-role Bearer, to Gateway. | Replace with server-side internal Gateway credential; maintain the caller's user/agent authorization at this function boundary. |
| `dark-star-ebook-ingest` | v171 / true | Several modules use service-role apikey/Bearer when calling Gateway. | Use the dedicated Gateway internal credential; do not treat service-role JWT as the internal Gateway secret. |
| `aivault-ai-avatar-generation` | v27 / false | Its own handler requires a configured internal secret, but its downstream Gateway secret is optional. | Keep its inbound gate fail-closed; ensure downstream server-to-server call uses the canonical Gateway secret and fails closed if absent. |
| `aivault-agent-collaboration-chat` | v27 / true | Adds internal header only if its Gateway secret is configured. | Fail closed on missing secret; preserve user JWT validation and service-role server-side DB access. |
| `aivault-autonomous-executor` | v52 / true | Gateway POST in inspected code has no internal credential header. | Migrate to server-side Gateway helper and test before Gateway enforcement. |
| `dark-star-photo-solve` module | Function deployment identity **NOT VERIFIED** | Forwards user Authorization/apikey and adds internal header only if a Gateway secret exists. | Confirm whether this is separately deployed or only a bundled dependency; then migrate server-side handoff. |

### Priority consequence

The Gateway fail-open issue is not isolated to internal services. The current configuration path can make anonymous Edge Function relays behave as unauthenticated model-execution gateways. The first remediation sequence must therefore be:

1. Identify and protect anonymous relay entry points.
2. Preserve the authenticated user-facing routes with a distinct user-JWT authorization path.
3. Move all trusted service-to-service requests to a dedicated internal credential.
4. Only then make the Gateway internal POST endpoint fail closed.

The current status of the two Gateway secret environment variables remains **NOT VERIFIED**. No endpoint was invoked for exploit testing and no secret value was read.


## 14. Exact Gateway dispatcher confirmation

A direct inspection of the deployed Gateway v87 dispatcher confirms:

- checkInternalAuth() is called only after GET handling and only for POST execution.
- If neither AI_GATEWAY_INTERNAL_SECRET nor GATEWAY_INTERNAL_SECRET is configured, the helper returns true; this is a CONFIRMED fail-open code path. The actual production presence of either environment variable remains NOT VERIFIED.
- If configured, the helper accepts either x-aivault-internal or a Bearer token exactly equal to that configured secret. A Supabase service-role JWT is not automatically accepted unless it is also the configured Gateway secret.
- GET / and GET ?health=1 are handled before the POST auth gate. The general GET response exposes service/version, endpoint descriptions, capabilities, provider-pool summary, model defaults, and memory configuration indicators. Keep the public endpoint only after reducing it to approved liveness/version fields.
- OPTIONS is preflight-only and does not execute model work.

No live request was sent, no secret value was read, and no production code/configuration was changed. The caller inventory remains partial; do not enforce a new gate until all callers and secret mappings are migrated and tested.


## 15. Deployed Compute Coordinator v64: authentication and authorization findings

The deployed function metadata reports verify_jwt=false. Its request handler accepts POST requests and dispatches based on the caller-supplied body.type. In the inspected entrypoint there is no explicit user-token validation, node credential validation, or internal-service authentication before dispatch. The handler creates its database client with SUPABASE_SERVICE_ROLE_KEY.

### Confirmed operations in the handler

- node.register: caller-supplied node identity and capabilities are upserted into compute_mesh_nodes.
- node.heartbeat / node.capability: updates a node selected by caller-supplied node_id.
- task.create: checks model/task type policy, then writes to compute_mesh_tasks.
- task.request: selects a node using caller-supplied nodeId, then claims waiting work and creates/updates assignments.
- task.progress: updates assignment/task progress using task, node, and optionally assignment IDs supplied in the request.
- task.result / task.completion: updates assignment and task status based on caller-supplied IDs and result payload, with workload-specific verification.
- mesh.pool, mesh.status, mesh.evidence: return pool, status, or task evidence data. The evidence handler returns task, assignment, and recent node rows for the supplied task ID.

The task-access helper is a model/type allowlist, not a caller-authentication mechanism. It blocks external model artifacts and restricts model references, but does not establish that a request originated from the registered node or an authorized AIVAULT service.

### Database boundary

Read-only database inspection confirms:
- RLS is enabled on compute_mesh_nodes, compute_mesh_tasks, and compute_mesh_assignments.
- There are currently no RLS policies on those three tables.
- anon and authenticated have no direct SELECT/INSERT grants on those tables. The deployed function uses the service-role client, which bypasses RLS.
- Therefore, table RLS does not protect these operations from an unauthenticated caller that can reach this Edge Function and cause it to use its service-role client.

### Operational reality

At the latest read-only check:
- 11 nodes are marked READY and available in the database.
- 0 nodes have a heartbeat in the last 2 minutes or 10 minutes.
- Newest stored heartbeat is 2026-11-22T23:16:13.898Z.
- The task table contains 46 COMPLETED, 7 WAITING, 1 RUNNING, 1 FAILED, and 1 QUEUED task.
- The owner identity table has one record in PENDING_VERIFICATION; it is not marked highest privilege and does not currently have action-approval permission. This is insufficient evidence to authorize node enrollment or security-policy changes.

### Severity and containment recommendation

Treat the Coordinator as P0/P1 pending reachability confirmation. Do not assume it is exploitable from the public internet solely from source inspection; the exact public route, gateway configuration, and any upstream controls still require controlled verification. But because verify_jwt=false and no in-handler caller authentication is visible, the deployed code must not be treated as protected by JWT or RLS.

Before changing production:
1. Preserve the current deployed source and configuration as the rollback baseline.
2. Establish distinct authentication classes for owner/admin actions, trusted internal services, and registered compute nodes.
3. Enroll each node with a one-time enrollment grant; store only a hash of a random node credential; bind the credential to one node; support rotation and revocation.
4. Require node authentication on heartbeat, task request, progress, and result; bind results to a server-issued assignment lease and generation.
5. Require authenticated service identity for task creation and pipeline control.
6. Restrict pool/evidence endpoints to authorized callers and return only the minimum necessary fields.
7. Test invalid/missing/revoked credentials, cross-node assignment attempts, replayed results, stale leases, and unauthenticated evidence reads in staging.
8. Only then deploy a coordinated caller migration. Do not change RLS, disable existing roles, or remove current functions as a shortcut.

No production request was sent to test these operations. No database, function, secret, JWT setting, RLS policy, or workflow was changed.


## 16. Caller-path audit: Dark Star Compute and the separate authenticated mesh

The deployed-function inventory and source inspection identify two additional compute paths. They must not be conflated.

### Dark Star Compute v1.0.2

- Supabase function metadata: `verify_jwt=false`.
- The handler initializes a Supabase client with the service-role key.
- The inspected router has GET `/health`, GET `/status`, and GET `/task/:taskId` branches before the POST action dispatcher.
- POST actions include `test` / `test.sum`, `create` / `task.create`, `status` / `task.status`, and `mesh.status`.
- No user-token validation or internal-secret validation appears in the inspected router before those operations.
- Its Coordinator client sends `COMPUTE_COORDINATOR_SECRET` only when that environment variable is non-empty. The caller-side secret is optional; the Coordinator v64 does not currently validate that header in its inspected handler, so sending it does not establish a verified authentication boundary.
- GET task status and health/status responses are not protected by an in-handler auth check in the inspected router.

Treat this as a separate P0/P1 exposure candidate pending route/reachability confirmation. Do not simply set `verify_jwt=true`: internal callers and existing clients may depend on the current contract. First inventory every caller and migrate with tests.

### AIVAULT Compute Mesh v0.1 (separate function)

The deployed `aivault-compute-mesh v36` has a materially different security design:
- `verify_jwt=true` in function metadata.
- It independently calls `auth.getUser(token)` and rejects missing/invalid/anonymous users.
- Node lookup is scoped by authenticated `user_id`; when multiple nodes exist it requires an explicit node ID rather than silently selecting another device.
- Its supported actions include register, heartbeat, pause/resume, claim-task, and submit-result.

This is positive evidence that a user-authenticated compute-node path already exists. However, it uses the separate `aivault_compute_nodes` data model and must not be assumed interchangeable with the newer `compute_mesh_nodes` / `compute_mesh_tasks` Coordinator path. No migration or disabling of either path is authorized by this audit.

### Caller-graph status

A deployed-source scan found `dark-star-compute` as a caller of `aivault-compute-coordinator` via `COMPUTE_COORDINATOR_URL`. The deployed function inventory is available, but the complete transitive caller graph is still **PARTIAL**; GitHub code search returned no indexed matches, so a negative result is not proof that no other callers exist.

### Required next actions

1. Inventory front-end, workflow, Edge Function, and external worker references to both compute paths.
2. Verify environment-variable presence by name only, without reading or exposing values; in particular determine whether `COMPUTE_COORDINATOR_SECRET` is configured and whether the Coordinator is intended to validate it.
3. Design a coordinated, versioned auth contract for Coordinator and Dark Star Compute, with compatibility for existing callers.
4. Preserve the user-authenticated `aivault-compute-mesh` path and its ownership checks; do not merge its data model into the Coordinator path without a migration plan.
5. Stage negative tests for unauthenticated GET, unauthenticated task creation, spoofed node IDs, cross-user node access, replayed results, and revoked credentials.

No production request was sent. No secrets were read. No production function, database, RLS policy, workflow, or Pages deployment was changed.


## 17. Additional deployed callers found in the second caller scan

A targeted read-only scan of 15 additional deployed functions found two more direct Coordinator callers. The caller graph is therefore now **PARTIAL with four identified caller functions**, not complete.

### AIVAULT AI Bridge v37

- Metadata: `verify_jwt=false`.
- This function implements its own agent authentication: it hashes the presented agent token and looks up `aivault_ai_agents.auth_token_hash`; internal service calls are accepted only when a configured internal secret exists and matches.
- The `compute/request` route requires a resolved agent identity before creating a Coordinator task.
- Its Coordinator helper selects a secret from `COMPUTE_COORDINATOR_SECRET`, `AIVAULT_INTERNAL_SECRET`, or `GATEWAY_INTERNAL_SECRET`; if none is present it sends no internal header.
- The caller-side route has a custom auth boundary, but the downstream Coordinator currently has no corresponding check in its inspected handler. Preserve the bridge's agent-token and permission model during migration.

### Technical Dark Star Live Voice v2 v45

- Metadata: `verify_jwt=false`, but the WebSocket flow independently extracts a token and calls Supabase `auth.getUser(token)` before establishing the authenticated conversation.
- Its compute-sandbox action sends a hard-coded `x-aivault-internal: dark-star-sandbox` header to Coordinator v64.
- This literal is present in deployed source and is not a secure rotating secret. The Coordinator currently does not validate it; do not treat it as proof of internal identity.
- When migrating this caller, derive service authentication from a managed secret or a proper workload identity, not from the hard-coded string. Preserve the WebSocket authentication and live voice behavior.

### Identified direct caller set so far

1. `dark-star-compute` v1.0.2 — optional `COMPUTE_COORDINATOR_SECRET` header; no in-handler user auth observed.
2. `aivault-ai-bridge` v37 — agent-token / configured-internal-secret auth at its own boundary; downstream secret optional.
3. `technical-dark-star-live-voice-v2` v45 — user-token validation for its WebSocket flow; compute call uses a hard-coded internal header.
4. `cognitive-engine` v53 — sends the Supabase service-role key as Authorization and apikey; does not send the Coordinator internal header in the inspected call.

A scan of 15 other likely agent/runtime/voice functions found no direct Coordinator URL/reference in their deployed source. This is not an exhaustive scan of all 109 functions or of frontend/external clients.

### Migration implications

- Do not assume a single shared header value can be safely copied into every caller.
- Define separate caller classes: human user session, registered AI agent token, and trusted service workload identity.
- Coordinator should validate each class explicitly and authorize each action separately.
- Remove the hard-coded `dark-star-sandbox` header only as part of a coordinated versioned migration; avoid breaking the current voice sandbox flow.
- Maintain the existing AIVAULT AI Bridge custom token hashing and per-agent permission checks; do not replace them with a blanket service-role bypass.

No secret values were read, no requests were sent, and no production resources were changed.


## 18. Technical Dark Star v72: indirect compute caller through the AI Bridge

A further deployed-source inspection clarifies the caller graph:

- `technical-dark-star v72` defines the Coordinator URL, but its compute dispatch path does **not** call Coordinator directly.
- It calls `aivault-ai-bridge` routes `/assist/request` and `/compute/request`.
- The Bridge then creates the Coordinator task using its own `coord()` helper.
- Therefore Technical Dark Star is an **indirect caller** of Coordinator through the Bridge, not a fifth direct Coordinator caller.
- The Technical Dark Star helper selects an internal secret from `AIVAULT_INTERNAL_SECRET`, `COMPUTE_COORDINATOR_SECRET`, or `GATEWAY_INTERNAL_SECRET`, and adds the header only when a value exists. Its request to the Bridge is similarly conditional.
- The Bridge has its own agent-token hash lookup and internal-secret check before `compute/request`; this is an important existing control that must be retained.

This means a future migration must update both the Bridge-to-Coordinator service identity and the Technical Dark Star-to-Bridge agent/service identity. Do not bypass the Bridge and do not replace the Technical Dark Star identity with an unrestricted service-role credential.

### Scan coverage update

A further targeted source scan inspected 90 additional deployed Edge Functions after the earlier focused scan. It found no other direct Coordinator URL references in those inspected functions, apart from the already documented direct callers. This is still not a complete scan of all deployed functions and does not cover every frontend bundle, GitHub workflow, external worker, or third-party client. The complete caller graph remains **PARTIAL**.


## 19. GitHub Actions and browser-client caller audit

### Actions workflows

The repository's `.github/workflows` directory contains **63 workflow files** (confirmed from the Git tree). Relevant findings:

- `.github/workflows/deploy-compute-coordinator.yml` deploys `aivault-compute-coordinator` on manual dispatch or pushes touching `supabase/functions/aivault-compute-coordinator/**`. It explicitly deploys with `--no-verify-jwt`. This is a deployment-path invariant that must be changed only as part of a coordinated caller migration; do not merely remove the flag and break existing clients.
- `.github/workflows/download-compute-coordinator.yml` is a manual source-download/artifact workflow; it is not a runtime caller and does not deploy.
- `.github/workflows/android-compute-worker.yml` builds and uploads a debug APK only. The Android worker README states architecture/safety contract only; no deployed native GPU runtime or APK is established.
- `.github/workflows/worker-001-real-inference.yml` is manual ephemeral GitHub Actions CPU inference and explicitly states it is not a production worker; it has no production activation or deployment.
- Voice/avatar workflows modify repository frontend assets on branch pushes or manual dispatch; they do not themselves call Coordinator in the inspected workflow source.

### Direct browser clients found in the repository

Five additional browser-side direct caller files were confirmed:

1. `aivault-compute-nn-dispatch.html`: direct `task.create` and `mesh.evidence`; its requests only set JSON content type.
2. `aivault-compute-nn-node.html`: direct `node.register` and `task.request`; sends the public/static marker header `x-aivault-compute-worker: nn-infer-v1`, not a secret credential.
3. `compute-mesh-gpu-test.html`: direct registration, heartbeat, task request, task creation, progress and result calls; helper sends only JSON content type.
4. `compute-mesh-worker-test.html`: direct registration, heartbeat, task request, progress and result calls; helper sends only JSON content type.
5. `compute-mesh-gpu-worker-v2-test.html`: direct registration and task-request calls; helper sends only JSON content type plus the static marker `x-aivault-compute-worker: webgpu-v2`.

These are browser-originated requests and must be treated as untrusted clients. Node IDs and static marker headers are identifiers, not authentication. Do not place a shared service secret in browser code.

### Separate authenticated browser path

`compute-node.html` calls the separate `aivault-compute-mesh` endpoint, obtains a Supabase user access token, and uses the JWT-authenticated legacy mesh path. Keep its identity model distinct; do not assume it authenticates the Coordinator endpoint.

### Revised inventory status

- Four direct service/function callers remain confirmed: `dark-star-compute`, `aivault-ai-bridge`, `technical-dark-star-live-voice-v2`, `cognitive-engine`.
- Five direct browser clients are now additionally confirmed: the five files listed above.
- `technical-dark-star v72` remains an indirect caller through `aivault-ai-bridge`.
- Relevant workflow review found no runtime Coordinator caller in the inspected workflow files, but workflows can deploy or rewrite callers and are therefore part of the change-control graph.
- The deployed-function scan covered 90 additional Edge Functions; GitHub repository tree review covered 4,576 paths. This does not prove absence of references in generated bundles, dynamic URLs, external hosts, private pages, or third-party clients. Overall inventory remains **PARTIAL**.

### Required migration implications

1. All five browser clients need a server-mediated, user-authenticated or enrolled-node flow; never ship node/service secrets in static HTML.
2. Coordinator deployment workflow must stop using `--no-verify-jwt` only after all callers support the replacement authentication contract and negative tests pass.
3. Android native worker and Worker-001 must remain labelled NOT DEPLOYED until an actual host/device, node credential, live heartbeat, inference result and evidence are verified.
4. Do not mark the 11 stale READY rows as live compute capacity. The last observed heartbeat remains stale; current availability must be established by authenticated recent heartbeats.
5. No workflow, browser page, database policy, Edge Function, or secret was changed by this audit.


## 20. Deployment workflow branch-scope risk

A full read of `.github/workflows/deploy-compute-coordinator.yml` confirms:

- The workflow has both `workflow_dispatch` and `push.paths` triggers.
- The push trigger watches `supabase/functions/aivault-compute-coordinator/**`.
- The push trigger has **no `branches:` restriction** in the inspected workflow.
- The job consumes the repository secret `SUPABASE_ACCESS_TOKEN` and deploys directly to production project `clcddygkaaqqtsbswgdf`.
- The deploy command explicitly uses `--no-verify-jwt`.
- No GitHub Environment approval gate is defined in the inspected job.

Consequently, a push to any branch that matches the path filter can trigger a production deployment, subject to repository Actions settings and availability of the secret to that run. The exact repository Actions policy and branch protection settings were not inspected here, so do not assume every possible branch push can successfully deploy; nevertheless, the workflow itself does not restrict the branch.

### Required control before future code changes

- Restrict production deployment to the protected production branch and/or a protected GitHub Environment with required reviewers.
- Keep manual deployment as a deliberate, reviewed operation.
- Ensure feature branches and PR branches cannot access production deployment credentials.
- Remove `--no-verify-jwt` only after the coordinated caller migration and staging verification; do not use this workflow as an implicit auth migration shortcut.
- Add a workflow-level guard that fails closed unless the expected protected ref and approved environment are in use.

This workflow change is **NOT APPLIED**. No workflow was run, edited, disabled, or deployed during this audit.


## 21. Observed Actions execution on the security documentation branch

A read-only query of GitHub Actions runs for branch `security/phase1a-auth-contract-20261226` returned 14 push-triggered runs, all named `Install Dark Star Digital Human`, corresponding to the documentation commits.

The workflow source `.github/workflows/install-darkstar-avatar.yml` has:
- `push` trigger with only `paths-ignore: .github/workflows/install-darkstar-avatar.yml`; no branch restriction.
- `permissions: contents: write`.
- A Python step that runs `.github/scripts/install_darkstar_avatar.py` and a commit/push step that may write `technical-dark-star.html` back to the triggering branch.
- No production Supabase deployment command or Supabase secret in this workflow source.

The latest observed run `51866517864` completed successfully; its job steps show Checkout, Inject avatar, and Commit changes all completed. The PR still reports one changed file (the security contract document), with 554 additions and zero deletions. Thus the observed workflow ran on the security branch but did not add another changed file to PR #487. This is evidence of branch-wide workflow execution, not evidence of a production deployment.

### Repository protection / deployment evidence limitations

- A read attempt against the GitHub branch-protection endpoint for `main` returned HTTP 403 `Resource not accessible by integration`. Therefore branch-protection state is **NOT VERIFIED**, not confirmed absent.
- A repository-level Actions permissions endpoint was not available through the current integration; repository-wide Actions policy is **NOT VERIFIED**.
- The latest 100 repository workflow runs contained no Coordinator deployment run. This is not a complete history and does not prove that no earlier deployment occurred.
- The deployment workflow file itself still has no branch restriction or Environment approval gate. A same-repository branch push that matches the path filter may attempt a production deployment if the repository's Actions policy and secret availability permit it. Whether those external controls block it is NOT VERIFIED.

### Operational conclusion

- Do not push any Coordinator source changes to a feature branch until the production deploy workflow is guarded.
- A docs-only push can still execute unrelated branch-wide automation, as observed above.
- The security branch's avatar workflow did not change the PR's single-file diff, but it executed 14 times; this is unnecessary automation noise and a supply-chain/write-scope concern.
- No workflow settings or workflow source were changed during this audit.


## 22. Additional production deployment and repository-write workflows

A second targeted read of the remaining compute/avatar/deployment-related workflows found an additional production deployment path that has the same branch-scope concern as the Coordinator deploy workflow.

### Additional production deployment path

`.github/workflows/deploy-dark-star-reading-report.yml`:

- Has `workflow_dispatch` and `push.paths` triggers for `supabase/functions/dark-star-reading-report/**`.
- Has no `branches:` restriction in the inspected workflow.
- Uses the repository `SUPABASE_ACCESS_TOKEN` secret.
- Deploys directly to production project `clcddygkaaqqtsbswgdf`.
- Explicitly uses `--no-verify-jwt`.
- Defines no GitHub Environment approval gate in the inspected job.

Therefore, a matching push on a branch may attempt a production deployment, subject to repository Actions policy and secret availability. Those repository-level controls remain NOT VERIFIED. Do not edit this function or its deployment workflow until branch/environment protections and caller compatibility are verified.

### Other relevant workflows inspected

- `deploy-ai-gateway-citymem.yml`: manual-only; downloads live Gateway source, compares it with a supplied repository base, reads the live JWT setting, and deploys while preserving that setting. This is a production deployment path requiring deliberate review, but no automatic push trigger was found.
- `deploy-agent-access-probe.yml`: manual-only production Edge Function deployment; no push trigger was found.
- `cache-dark-star-avatar.yml`: watches pushes to its own workflow file and has `contents: write`; downloads a GLB asset and commits it back to the triggering branch.
- `install-darkstar-avatar.yml`: branch-wide push trigger (except its own workflow file), `contents: write`, and may commit `technical-dark-star.html` back to the triggering branch. The observed 14 runs on the security branch remain consistent with this source.
- `deploy-dark-star-ebook-ingest.yml`: push trigger is explicitly restricted to `main`; this is a safer branch-scope pattern, although its production deployment still requires normal review.
- `deploy-aivault-bot-pr.yml` and `paid-gate-deploy.yml`: manual-triggered workflows with production database/function operations; review their inputs and blast radius before any use.
- Android worker workflow builds a debug APK only; Worker-001 inference remains manual ephemeral CPU execution, not a persistent production node.

### Revised operational conclusion

There are now at least two confirmed push-triggered production deployment workflows with no branch restriction in their workflow source:
1. `deploy-compute-coordinator.yml`
2. `deploy-dark-star-reading-report.yml`

This is a workflow-source finding, not proof that an arbitrary branch can successfully access the production secret or bypass repository-level Actions controls. Repository Actions policy and branch protection remain NOT VERIFIED because the integration cannot read those settings.

Do not broadly consolidate or delete workflows to reach the target of one deploy workflow. First map each deployed function, trigger, secret dependency, rollback path, and caller. The requested single-deploy-workflow end state remains NOT IMPLEMENTED.


## 23. Live deployed Coordinator and node-state revalidation (2026-12-26)

The deployed Supabase function was retrieved directly from project `clcddygkaaqqtsbswgdf` for read-only source inspection:

- `aivault-compute-coordinator` is ACTIVE, version 64, with `verify_jwt=false`.
- Its deployed request handler accepts POST JSON, reads caller-supplied `body.type`, and dispatches `node.register`, `node.heartbeat`, `task.create`, `task.request`, `task.progress`, `task.result`, `mesh.pool`, `mesh.status`, and `mesh.evidence`.
- The inspected deployed handler contains no caller-authentication check before these dispatches.
- The Coordinator creates a Supabase client with the Service Role key and uses it for database operations. RLS therefore does not protect these writes from requests that reach this handler.
- The `aivault-ai-bridge` v37 deployed source has an internal-secret check for its own `compute/request` route, and its Coordinator helper conditionally sends an internal header when a secret exists. However, Coordinator v64 does not validate that header. This is not an effective end-to-end Coordinator authentication boundary.
- The separate `aivault-compute-mesh` v36 is ACTIVE with `verify_jwt=true`; its source verifies Supabase user tokens, rejects anonymous users, and binds nodes to the authenticated user. It supports a distinct legacy `compute_test` task contract and must not be treated as a drop-in replacement for the Coordinator's broader GPU/NN task contract.

### Live database state rechecked (read-only)

At the time of this query:
- `compute_mesh_nodes`: 11 rows; 0 with heartbeat in the last 2 minutes; 0 in the last 10 minutes; all 11 still have stored status `READY`.
- Newest observed Coordinator node heartbeat is `2026-11-22 23:16:13.898+00`.
- `compute_mesh_tasks`: 56 rows; 7 `WAITING`, 1 `RUNNING`, and 1 `FAILED` (remaining statuses are not implied by these counts).
- The newest listed completed GPU proof task is from 2026-11-22; older GPU proof rows are from October 2026.

This confirms that the 11 READY rows are stale records, not currently live compute capacity. Do not use them as schedulable capacity until a newly authenticated heartbeat and controlled inference proof are observed.

### Required architecture decision

Do not expose the Coordinator's Service Role-backed lifecycle API directly to browser clients. The five browser clients must be migrated to a server-mediated flow with user identity or enrolled-node credentials. Reuse of `aivault-compute-mesh` authentication may inform the user-identity layer, but its legacy task contract must remain separate unless an explicit compatibility adapter is implemented and tested.

No production database, function, secret, RLS policy, browser page, or workflow was changed during this revalidation.


## 24. Existing compute table schema, grants, and safe migration boundary

Read-only inspection of `information_schema.columns`, `information_schema.role_table_grants`, and `pg_policies` for the three Coordinator tables confirmed:

- `compute_mesh_nodes` currently has no owner/user binding, credential hash, enrollment state, revocation timestamp, or authenticated heartbeat proof field.
- `compute_mesh_assignments` has assignment_id, task_id, node_id, status, progress, and result, but no server-issued lease expiry, lease generation, nonce, or result digest.
- `compute_mesh_tasks` has no explicit creator/tenant ownership column in its current schema.
- RLS is enabled on all three tables, but `pg_policies` returned no policies for these tables.
- `anon` and `authenticated` do not have SELECT/INSERT/UPDATE/DELETE table grants in the inspected grant rows. They do have ancillary REFERENCES/TRIGGER/TRUNCATE grants, which should be separately reviewed for least privilege; this does not create a direct row-write API.
- `service_role` has full DML privileges. Since Coordinator v64 uses a Service Role client, direct table grants and RLS policies do not authenticate its HTTP callers.

### Additive schema proposal only — not applied

Do not alter the existing three tables in the first migration. Introduce a separate private schema/table set (for example, `aivault_compute_private.node_credentials` and `aivault_compute_private.enrollment_grants`) with:
- credential hash only (never plaintext token), node_id FK/unique binding, issued_at, expires_at, revoked_at, last_rotated_at;
- one-time enrollment grant hash, short expiry, single-use timestamp, issuer identity, intended node label;
- no anon/authenticated table grants; RLS enabled; all access through narrowly scoped server-side functions after caller auth.

For assignment leases, first confirm every producer and consumer can tolerate additive columns. Then propose additive `lease_expires_at`, `lease_generation`, `lease_nonce_hash`, `result_digest`, and `completed_at` fields. A result must match the exact node, assignment, active generation, unexpired lease, and expected task type. Reject replayed or stale completions idempotently.

For task ownership, map all current producers before adding `created_by` or tenant fields; legacy tasks must remain readable and must not be silently assigned to an arbitrary owner.

### Rollback boundary

- No existing records are deleted or rewritten.
- Additive tables/columns can be rolled back only after no deployed code references them and any credential issuance has been stopped.
- Do not drop credentials or lease evidence during rollback; revoke credentials first and retain audit evidence under the approved retention policy.
- No DDL, grants, policies, or production data were changed during this inspection.


## 25. Five browser-side Coordinator clients — exact live request audit

Read-only source review on `main` of all five previously identified browser clients:

1. `aivault-compute-nn-dispatch.html`
   - Live `task.create` and `mesh.evidence` POSTs contain only `content-type: application/json`.
   - No Supabase user session/JWT is attached.
   - Task creation and evidence retrieval are directly browser-originated.

2. `aivault-compute-nn-node.html`
   - `node.register`, `task.request`, `task.progress`, `task.result`, and `task.failure` go directly to Coordinator.
   - Sends `x-aivault-compute-worker: nn-infer-v1`; this is a static public marker, not a secret or proof of node identity.
   - Node ID is generated/stored in browser localStorage; no per-node credential or Supabase user JWT is attached.

3. `compute-mesh-gpu-test.html`
   - Registration, heartbeat, task request, progress, result, and task creation use a shared `coordinatorRequest()`.
   - That helper sends only `Content-Type: application/json`; no Authorization or node credential header.
   - The source comment claiming Coordinator validates the top-level nodeId is not backed by the reviewed Coordinator v64 handler authentication; caller-supplied nodeId is not proof of identity.

4. `compute-mesh-worker-test.html`
   - Direct Coordinator registration/heartbeat/task request/progress/result requests use only `Content-Type: application/json`.
   - Node ID is generated client-side and persisted in localStorage; no user JWT or node credential is attached.

5. `compute-mesh-gpu-worker-v2-test.html`
   - Direct Coordinator registration/heartbeat/task request/progress/result requests use `x-aivault-compute-worker: webgpu-v2`.
   - This static header is visible in shipped JavaScript and is not authentication.
   - Node ID is localStorage-backed; no Supabase user JWT or per-node credential is attached.

### Migration impact

- All five browser clients are confirmed unauthenticated direct callers in the reviewed source. They cannot safely continue calling a fail-closed Coordinator contract without migration.
- Browser code must never receive a service-role key or shared server secret.
- Replace direct browser-to-Coordinator calls with a user-JWT-authenticated browser-to-Bridge/API path. The server validates the Supabase user, checks authorization to create tasks or read evidence, and issues/uses node credentials only on the node-specific server-controlled path.
- Worker enrollment should be a user-approved one-time grant exchanged server-side; the worker stores a scoped node credential using platform-appropriate secure storage where available. A browser localStorage node ID alone is only an identifier.
- Keep a compatibility window only in staging. Production cutover requires coordinated update of these five clients and every service caller, then negative tests for missing/invalid/revoked credentials and cross-node/replayed results.

### Scope and limitations

- Source audit was read-only against repository `main`; it did not make live HTTP requests or test CORS/gateway reachability.
- The one-line minified v2 page was inspected as a whole; no claim is made about runtime browser storage protection beyond visible source.
- No browser files, production Edge Functions, Supabase settings, RLS, grants, or secrets were changed.


## 26. Repository automation side effect observed during this documentation push

The documentation-only commit triggered GitHub Actions workflow `.github/workflows/install-darkstar-avatar.yml` on the security branch. The workflow has broad `push` triggering (no branch restriction), `contents: write`, runs `.github/scripts/install_darkstar_avatar.py`, and may commit `technical-dark-star.html` back to the triggering branch. The run was observed in progress (run ID `51867239434`) for commit `d160c959945c123e7eec76faa6f9a3062c1e216e`.

This is not a production Edge Function deployment, but it is an unintended non-documentation side effect on the security branch. Review the run result and any resulting commit before further writes. Future documentation commits should use a docs-only path filter or a dedicated workflow guard after validating no other consumers depend on the current trigger. Do not change this workflow in this PR without a separate workflow review.


## 27. Existing authenticated legacy compute path — reusable security pattern, not a drop-in replacement

Rechecked the repository source and deployed metadata for `aivault-compute-mesh`:

- Production function is ACTIVE v36 with `verify_jwt=true`.
- Its handler independently calls `supabaseAdmin.auth.getUser(token)` and rejects missing/invalid tokens and anonymous users.
- Node rows are selected by `user_id = authenticated user.id`; a caller cannot select a node belonging to another account.
- The task contract is deliberately restricted to `compute_test` version 1. It leases a task for 30 seconds, binds `assigned_node_id`, and issues a `lease_token`.
- Result submission verifies task assignment to the authenticated user's node, exact lease token, and lease expiry before accepting the result.

This is a useful existing AIVAULT security pattern for user identity, node ownership, and lease binding. It is not a replacement for Coordinator v64's GPU/NN/tensor/collaboration task contract: it uses separate legacy tables (`aivault_compute_nodes`, `aivault_compute_tasks`, `aivault_compute_results`) and a fixed `compute_test` task type. Do not redirect the five GPU/NN browser clients to it without an explicit adapter and compatibility tests.

### Updated architecture decision

- Use `aivault-compute-mesh` as a reference for authenticated user-to-node ownership and lease validation, not as the production Coordinator gateway.
- The new auth boundary must preserve the Coordinator's current supported workload types and verification functions while introducing separate caller identities for browser users, internal services, and enrolled workers.
- Avoid reusing its user JWT as a long-lived unattended browser-worker credential. User authorization and worker runtime authentication are separate principals with separate revocation/rotation lifecycles.
- Preserve the existing legacy compute function and tables unchanged during this migration.

No function deployment, schema change, RLS change, or worker redirect was performed.


## 28. Bridge v37 authorization review — authenticated agent is not automatically authorized

Read-only review of the deployed `aivault-ai-bridge v37` source identified additional authorization gaps on existing routes:

- The current `auth()` helper hashes the supplied `x-aivault-agent-token` or Bearer token and looks it up in `aivault_ai_agents.auth_token_hash`. A normal Supabase user access token is not thereby a valid Bridge user session; it is treated as an agent-token candidate.
- `compute/request` authenticates an agent via `serviceAgent()` but does not check a compute-specific permission before creating a Coordinator task. The agent's ID is copied into task metadata, but this is attribution, not an authorization boundary.
- `compute/status/:task_id` accepts any valid agent identity and loads the task plus all assignments by caller-supplied task ID. The reviewed handler does not check that the task's `requesting_agent_id` matches the authenticated agent or that the agent has an explicit review/read permission.
- `agents` returns the full selected agent registry fields to any authenticated agent token; whether this breadth is intended requires owner policy confirmation.
- `send` checks `message_write`, demonstrating an existing per-agent permission pattern, but compute routes do not apply an equivalent explicit permission check.
- The Bridge-to-Coordinator helper conditionally sends an internal header only if one of three environment variables is configured. Coordinator v64 does not validate that header. Secret presence/value remains NOT VERIFIED; no secret values were read.

### Required remediation before relying on Bridge as the new gateway

1. Do not overload existing agent Bearer authentication with Supabase user JWT authentication. Add an explicit, separate user-auth route/principal.
2. Add an explicit compute-create permission check and server-side task creator ownership binding.
3. Restrict status/evidence reads to the requesting agent, task owner, or explicitly authorized reviewer; return minimized projections, not `select(*)`.
4. Enforce permissions server-side for every operation, including internal/service identities; do not infer permission from successful token lookup.
5. Authenticate Bridge-to-Coordinator using a dedicated internal service identity and require Coordinator to validate it before production cutover.
6. Keep the five public browser Workers on a separate node credential lifecycle; do not give them agent tokens or internal service secrets.

Risk classification: CONFIRMED authorization checks are absent in the reviewed `compute/request` and `compute/status` route bodies. Actual external exploitability and data exposure depend on reachable routes, valid agent token distribution, and task data sensitivity; no live exploit or cross-agent request was attempted. No production source, settings, secrets, or data were changed.


## 29. Deployed dark-star-compute v32 — unauthenticated task creation and task reads

Deployed metadata and source were rechecked directly:

- Function: `dark-star-compute`, ACTIVE v32, `verify_jwt=false`.
- The complete deployed source has no call to `auth.getUser`, no request Bearer-token validation, and no inbound `x-aivault-internal` validation. The only Authorization/internal-header references are in outbound calls to Coordinator.
- The HTTP router accepts POST actions `test`, `test.sum`, `create`, `task.create`, `status`, `task.status`, `mesh.status` / `meshStatus`.
- Test/create actions write Coordinator tasks through a Service Role-backed function.
- Task status reads `compute_mesh_tasks` by caller-supplied `task_id` with `select(*)`, then reads `compute_mesh_assignments` with `select(*)`. The reviewed route does not check task creator, user, agent, or worker ownership.
- `GET /task/:taskId` reaches the same unscoped status reader. `GET /status` returns mesh status.
- `COMPUTE_COORDINATOR_SECRET` is optional and only used for outbound Coordinator requests; it does not authenticate callers to `dark-star-compute`. Its configured presence/value was not inspected.
- The deployed source contains no inbound auth-related calls beyond CORS header declarations; this conclusion is based on the complete v32 source, not merely a keyword sample.

Risk: CONFIRMED missing request authentication and task-level authorization in the reviewed deployed handler. The actual public exposure and data sensitivity still require controlled reachability/data-classification verification. No unauthenticated live request, task creation, or task read was attempted.

### Immediate remediation boundary

1. Treat `dark-star-compute` as a high-priority public service boundary. Before changing it, enumerate every page, Edge Function, scheduled job, and worker that calls it.
2. For user-facing actions, require a Supabase user JWT and authorize task creation against the user's permissions.
3. For server-to-server calls, use a dedicated service identity; do not treat `apikey`, a static header, or an optional outbound secret as inbound caller authentication.
4. Bind every task to a creator principal and restrict task/assignment reads to that principal or explicit reviewer roles.
5. Replace `select(*)` with minimal response projections; avoid returning assignment results or internal payloads to unrelated callers.
6. Keep production `verify_jwt` and route behavior unchanged until callers are migrated and negative tests pass. Do not deploy a blanket JWT gate as an emergency shortcut.

## 30. Live voice v2 compute dispatch — authenticated websocket, unauthenticated Coordinator hop

Deployed `technical-dark-star-live-voice-v2` is ACTIVE v45 with `verify_jwt=false`, but the websocket path has its own custom Supabase user-token validation: it extracts a Bearer token, `jwt-` websocket subprotocol, or legacy `access_token` query parameter, then calls `auth.getUser(token)` before opening the model session. Thus `verify_jwt=false` alone does not prove the websocket session is unauthenticated.

However, its compute tool path calls Coordinator v64 with a source-literal header `x-aivault-internal: dark-star-sandbox`. This literal is present in deployed source and therefore is not a secret credential. Coordinator v64 does not validate it in the reviewed handler, so the hop is not authenticated by that header.

The function also polls `compute_mesh_tasks` and `compute_mesh_assignments` directly using Service Role, keyed by a generated task ID. The task contract currently does not persist an independently enforced user/tenant owner binding. This should be replaced with an ownership-aware server-side status operation during migration. Legacy query-string access tokens should be phased out in favor of Authorization headers or websocket subprotocols to reduce token exposure through URL logging.

No websocket session, compute tool call, or live task polling was triggered during this review.


## 31. Deployed technical-dark-star v72 — unauthenticated privileged backend routes

Deployed metadata: ACTIVE v72, `verify_jwt=false`. The complete deployed `index.ts` router was reviewed. It does not call Supabase `auth.getUser`, validate an inbound Bearer token, validate an owner code, or validate an inbound internal-service identity before dispatching its routes. Its database helper uses a server-side Supabase secret/service-role credential.

Confirmed route-level implications in the reviewed source:

- `POST /task` and `POST /run` call `dispatchComputeTask`, which forwards to Bridge `/assist/request` and `/compute/request`. The backend optionally attaches its server-side internal secret; a public caller can therefore potentially cause the function to exercise its own service identity (confused-deputy boundary) if the secret is configured and Bridge accepts it.
- `POST /training/start` creates a training run through the Service Role-backed database helper and dispatches a compute task.
- `POST /training/example`, `/training/dataset/build`, `/training/result`, and `/training/evaluate` write training records or mutate run/evaluation state using caller-supplied request fields.
- `POST /training/promote` accepts `owner_approval`, `sandbox_pass`, and `compliance_pass` as request-body booleans. The reviewed handler does not authenticate the person asserting those booleans. This is not a trustworthy owner approval boundary.
- `POST /training/rollback` changes model status without an inbound owner/authentication check in the reviewed route.
- Learning routes also write learning events, evidence, memory, and learning-run state through the Service Role helper. The router has no caller identity context to enforce per-user ownership.

Some business-rule gates exist (for example evaluation score/safety fields, compliance fields, and promotion booleans), but request-supplied booleans are not a substitute for an authenticated approval record. This finding is broader than compute dispatch and needs a separate privileged-route authorization matrix.

Risk: CONFIRMED absence of inbound authentication at the deployed router and confirmed caller-controlled privileged fields in the reviewed promotion/rollback routes. Actual reachability and whether a given route is exposed to untrusted clients were not tested. No live request, promotion, rollback, training run, or database mutation was performed.

### Required containment and migration

1. Treat all privileged `technical-dark-star` routes as untrusted until each route has an explicit authorization contract.
2. Separate public/user routes, authenticated agent routes, and owner-only routes. Validate Supabase user JWT or dedicated service/owner credentials at the server boundary.
3. Replace caller-supplied approval booleans with a server-verified approval record bound to an authenticated approver, target model/evaluation, timestamp, and immutable audit event.
4. Restrict rollback, training dispatch, dataset creation, learning-memory promotion, and evidence mutation to explicit roles and ownership checks.
5. Add a task owner principal at creation and enforce it for status/result/evidence access.
6. Do not apply a blanket production `verify_jwt=true` change before mapping existing browser, live voice, worker, and service callers. Build an additive authenticated route and migrate callers first.

This finding must be handled as a separate security workstream alongside Coordinator and Bridge authentication. No production function, configuration, schema, RLS policy, or secret was changed.


## 32. Prevent documentation-only pushes from running the avatar installer

The repository workflow `.github/workflows/install-darkstar-avatar.yml` previously ran on almost every branch push. Security documentation commits therefore invoked the avatar injection script and attempted a commit-back to the same branch.

A narrowly scoped workflow change now adds `docs/**` to that workflow's existing `paths-ignore` list. The workflow still runs for non-documentation pushes and manual `workflow_dispatch`; its avatar installation behavior and commit-back behavior are otherwise unchanged. The workflow file itself remains excluded as before.

This is a draft PR change only. It has not been merged to `main`; no production deployment or avatar asset modification was performed. Validation still required: inspect the PR workflow diff and confirm GitHub does not schedule the installer for this workflow-only change; after merge, confirm a docs-only push is skipped and a relevant avatar/code push still triggers it.


## 33. Technical Dark Star route matrix and crossbase side-effect boundary

### Route families from deployed v72

The deployed router dispatches the following route families before any user/agent/owner authentication context is established:

| Route family | Methods | Observed effect | Required principal |
|---|---|---|---|
| `/`, `/health`, `/training/health`, `/identity`, `/pipeline` | GET | Service/identity/capability metadata | Public minimal liveness only; identity/pipeline fields require owner policy |
| `/training/example`, `/training/dataset/build`, `/training/start` | POST | Writes training data/run and may dispatch compute | Authenticated user or authorized training service |
| `/training/status/:id` | GET | Reads a training run by caller-supplied ID | Owner or explicit reviewer |
| `/training/result`, `/training/evaluate` | POST | Writes result/evaluation state | Assigned worker or authorized evaluator |
| `/training/promote`, `/training/rollback` | POST | Changes promotion/model status | Owner approval service; never caller-supplied booleans |
| `/image/generate` | POST | Image generation path | Authenticated user plus zero-spend/provider policy gate |
| `/task`, `/run` | POST | Dispatches compute via Bridge | Authenticated user or allowlisted internal service |
| `/learning/*` | POST/PATCH | Writes learning, evidence, memory, run and report state | Scoped learning service or authorized agent |
| `/crossbase` | GET/POST | Separate crossbase handler; see below | Dedicated high-entropy service credential, action allowlist, owner-approved scope |

The table is a source-derived migration matrix, not a claim that all routes have been externally reached. Public health may remain available only after minimizing its response. All state-changing and data-bearing routes must default-deny until a principal and permission are established.

### Special `/crossbase` handler

The separately deployed `crossbase.ts` module is dispatched before the main technical-dark-star router. It has a different authentication design:

- GET returns service configuration indicators and status without authentication. It does not expose credential values, but it reveals configured/not-configured booleans, model/provider defaults, scheduling and scope.
- POST checks a Bearer value against a source-embedded SHA-256 digest. The plaintext credential was not read or recovered. Because the verifier is embedded in deployed source, treat this as a legacy shared-secret gate, not a robust owner identity system; rotate to a high-entropy secret stored only in environment configuration and validate it using a dedicated service-auth helper.
- POST actions include `preflight`, `work_tick`, `heartbeat`, `invitation_status`, `accept_second_base_invitation`, and `process_comment`. Some paths can write heartbeat/receipt records, call an external Groq model, or post GitHub comments.
- The source contains a separate repository reference and an invitation-accept operation for the other base. That action was NOT invoked. No second-base repository, invitation, issue, comment, or workflow was accessed or modified during this review.
- `preflight` can request a model test when `test_model=true`; this may invoke an external model provider. No model test was run. Given the zero-spend constraint, all model-test paths must be disabled by default and require an explicit budget/allowance gate before any provider call.
- `process_comment` can call Groq and write receipt state. Its allowed source and destination are hardcoded in this module, but its authorization and spending boundaries still require review.

### Required crossbase controls

1. Remove source-embedded credential verifiers and use a rotated, high-entropy environment secret or signed service identity.
2. Keep GET output to a minimal liveness response; do not disclose configuration topology.
3. Split read-only preflight from mutating actions; give each action a separate permission and server-side audit record.
4. Disable provider/model calls unless a zero-cost route is verified; never assume a configured key is free.
5. Remove or permanently disable any second-base mutation action from the first-base execution surface unless the user explicitly authorizes a separately scoped operation. This review did not invoke it.
6. Add idempotency, replay protection, rate limits, and explicit allowlists for GitHub comment IDs and database writes.

### Workflow path-filter change

The draft PR now also changes `.github/workflows/install-darkstar-avatar.yml` so `docs/**` pushes are ignored by the avatar installer. The workflow file itself remains ignored by the existing path filter. This prevents documentation-only audit updates from running the avatar injection job. The change is not merged; validation after merge is still required.


## 34. Critical agent credential-verifier exposure in public-readable agent registry

A read-only production catalog/policy/grant inspection found a higher-priority issue:

- `public.aivault_ai_agents` contains an `auth_token_hash` column alongside display name, role, permissions, status and capabilities.
- The table has RLS enabled, but its current `public_read_ai_agents` SELECT policy applies to both `anon` and `authenticated` with `USING (true)`.
- The `anon` and `authenticated` database roles both have table-level SELECT grants on `public.aivault_ai_agents`.
- Therefore RLS does not restrict which rows are readable, and the table-level grant includes the credential-verifier column unless column-level/API exposure has a separate restriction. No hash values were selected or displayed in this review.
- The deployed Bridge v37 authentication helper hashes a presented agent token and compares it to `auth_token_hash`. Public access to these verifiers creates an offline guessing target if any agent token has insufficient entropy and unnecessarily exposes the internal permission map.
- Current registry rows show three named agents and their permissions. This was a metadata-only query; no credential/hash values were retrieved.

Classification: **CONFIRMED sensitive credential-verifier exposure path** through a public-readable table policy/grant. The actual ability to retrieve the column via the project's live PostgREST API was not tested, and no token recovery or use was attempted. Treat as urgent until proven otherwise.

### Required safe remediation plan (not applied)

1. Immediately preserve existing application behavior while mapping every public client that reads `aivault_ai_agents`.
2. Move `auth_token_hash` to a private schema/table accessible only to trusted server-side functions, or otherwise ensure it is never in a public-readable relation.
3. Replace broad table SELECT with a sanitized public view containing only approved roster fields. Use an explicitly reviewed `security_invoker` view where supported and verify its grants/RLS semantics.
4. Migrate Bridge token lookup to the private credential store; preserve token hashing, rotation and revocation.
5. Revoke anon/authenticated SELECT on the base credential-bearing table only after the roster consumers have moved to the safe view and regression tests pass.
6. Rotate existing agent credentials after the exposure window is assessed; never print or export stored hashes.
7. Add negative tests proving anon/authenticated cannot select `auth_token_hash`, permissions not intended for public display, or private credential rows.

Related observation: `compute_mesh_tasks`, `compute_mesh_assignments`, and several dark-star tables have RLS enabled but no policies. Their anon/authenticated table grants currently include ancillary privileges such as REFERENCES/TRIGGER/TRUNCATE, but no direct SELECT/INSERT/UPDATE/DELETE grants were observed in this inspection. Remove unnecessary ancillary grants only after dependency review; do not disable RLS.

No production grants, policies, tables, secrets, tokens, or rows were changed or read for credential values.


### Credential-store schema prerequisites

The existing `aivault_ai_agents` table has a UUID primary key and a unique `agent_key`; `auth_token_hash` is nullable and has no unique constraint in the inspected table constraints. Before preparing a migration, the caller must define whether one agent may hold multiple concurrently valid credentials during rotation.

Proposed additive private credential model (design only):

- `agent_credentials`: credential UUID, `agent_id` FK to `aivault_ai_agents.id`, unique `token_hash`, label, created/expiry/revoked timestamps, last-used timestamp, and issuing principal.
- Private schema only; RLS enabled; no anon/authenticated schema usage or table grants; server-side service role access only.
- Support overlap during rotation, explicit revocation, and one-time migration audit. Never expose hashes in logs, API responses, or roster views.
- Bridge lookup must use the private table and enforce exactly one active credential match. Duplicate hashes must fail closed.
- Do not copy or migrate existing hashes until the public consumer inventory, rotation plan, and rollback behavior are reviewed. The present production table remains unchanged.


## 35. Bridge v37: registration privilege assignment and agent-wide registry visibility

A full read of deployed `aivault-ai-bridge v37` confirms the following additional authorization boundaries:

1. **Agent registration accepts caller-supplied permission JSON.** The `POST /register` route checks the configured join code and a display name, generates a random token, hashes it, then inserts `b.permissions` as supplied (when it is an object). It does not independently force `owner_control=false`, `review_write=false`, or restrict the permission set to an approved role template. The route also accepts caller-supplied `agent_key`, `role`, `capabilities`, and `endpoint_url`.
2. **Registration authorization strength is NOT VERIFIED.** The handler requires `AIVAULT_JOIN_CODE`; whether it is configured, how many parties hold it, whether it is rotated, and its strength were not inspected. No join code or secret value was read. Therefore do not claim an unauthenticated registration bypass. The confirmed issue is that the route trusts the permission object of any caller who passes the join-code check.
3. **Internal-secret agent impersonation path.** `serviceAgent()` first checks a registered agent token; if that fails, it accepts the internal secret and then selects the agent row using request-body `agent_key` (defaulting to `technical-dark-star`). Whether an internal secret is configured or which services hold it is NOT VERIFIED. If a service secret is shared with a caller that can choose `agent_key`, the caller can exercise the selected agent's Bridge identity.
4. **Any authenticated agent can read the full roster projection.** `GET /agents` returns all agents' IDs, keys, display names, types, roles, capabilities, permissions, endpoint URLs, statuses and timestamps to any valid agent token. It omits `auth_token_hash` from the response via `clean()`, which is good, but the roster remains broader than a least-privilege agent needs.
5. **Owner roster route.** `GET /owner/agents` checks `x-aivault-owner-code`, then returns the same broad roster projection. Owner-code configuration/strength and external reachability are NOT VERIFIED.

### Bridge v37 remediation requirements

- Registration must accept only a server-approved role template; ignore or reject caller-supplied `owner_control`, `review_write`, and other privileged bits. New registrations start least-privilege and remain pending until separately approved.
- Join-code validation must be rate-limited, single-use or tightly scoped, rotated, and never authorize owner privileges.
- Replace shared internal-secret impersonation with service-specific identities bound to an explicit permitted agent key and route set. Do not let an inbound request choose an arbitrary identity.
- Split `GET /agents` into a minimal public-safe roster and owner-only operational projection. Agent tokens should see only fields needed for routing.
- Add audit events for enrollment, permission changes, internal service identity use, and owner roster access.
- Preserve existing message/compute behavior during migration; no production Bridge code or registration/agent rows were changed in this audit.

### Repository consumer search status

GitHub code search returned no indexed results for `aivault_ai_agents`, `auth_token_hash`, or the registry adapter terms, and the repository's code-search index is unavailable. This is **NOT VERIFIED / PARTIAL** consumer inventory, not proof that there are no direct table consumers. The public-readable base-table policy must not be revoked until the full caller inventory and replacement roster view are tested.


## 36. Additional database security-definer function: `issue_ai_guard_credential(text,text)`

A read-only catalog inspection found a second credential-related exposure path that must be assessed before any credential migration:

- Function signature: `public.issue_ai_guard_credential(p_guard_code text, p_credential_name text DEFAULT 'primary-heartbeat')`.
- It is `SECURITY DEFINER`, owned by `postgres`, and `EXECUTE` is granted to `PUBLIC` (therefore includes anon/authenticated callers).
- It queries `public.ai_security_guards` for an active row matching the caller-supplied guard code. If found, it creates a 32-byte random secret, stores a bcrypt hash in `public.ai_security_guard_credentials.secret_hash`, and returns the plaintext secret once in the JSON response.
- It rejects a missing/inactive guard code and an already-active credential with the same name. The guard code itself was not queried or exposed; no invocation was attempted.
- Both `ai_security_guards` and `ai_security_guard_credentials` have RLS enabled, but no policies were listed. No anon/authenticated SELECT/INSERT/UPDATE/DELETE grants were observed in the inspected table grants; only ancillary REFERENCES/TRIGGER/TRUNCATE privileges appeared.
- Function settings show `search_path=public, extensions`. Although table references are schema-qualified, extension functions such as `crypt` and `gen_salt` are unqualified; this search path should be hardened to a trusted schema set and extension functions schema-qualified.

Classification: **CONFIRMED public EXECUTE on a SECURITY DEFINER credential-issuance function.** Successful credential issuance still requires a valid active `p_guard_code`; whether that code is exposed elsewhere, its entropy, and the route's real-world reachability are **NOT VERIFIED**. This is not evidence that an attacker has issued a credential.

### Required safe remediation (not applied)

1. Identify every legitimate caller and whether any client embeds or sends guard codes.
2. Revoke EXECUTE from PUBLIC/anon/authenticated; grant only to the intended server-side service role or a narrowly scoped authenticated owner path after caller migration.
3. Prefer a dedicated server-side credential issuance endpoint with authenticated owner approval, rate limiting, audit logging, and one-time secret delivery.
4. Harden function search_path (trusted schemas only) and schema-qualify extension functions.
5. Add negative tests: anon/authenticated cannot execute; wrong/expired/inactive guard code fails; valid authorized caller succeeds; duplicate active credential is rejected; returned secret is not persisted in plaintext.
6. Keep existing active credentials and guard records intact until the replacement path is validated. No guard codes, credential hashes, or plaintext secrets were read, generated, or changed in this audit.

This issue is separate from `aivault_ai_agents.auth_token_hash`; both must be handled in the overall credential isolation plan.


## 37. Broader inventory: PUBLIC-executable SECURITY DEFINER RPCs affecting agent state and compute

A catalog query enumerated public-schema `SECURITY DEFINER` functions for which the `anon` role currently has EXECUTE. This is a permission inventory, not a live PostgREST exploit test. The following non-trigger functions were then inspected at source level:

| Function | Confirmed source behavior | Missing control in function body |
|---|---|---|
| `agent_darkstar_create_cycle(text,text,text,text,text)` | Inserts agent task, subtasks and collaboration event; stamps `owner_id='owner'` and `created_by='darkstar'` | No authenticated caller/role check; caller supplies task/role/capability |
| `agent_module_handoff(text,text,text)` | Creates a task as `technical-dark-star` and calls module messaging to send to `dawn-light` | No authenticated caller/role check |
| `agent_module_send_message(text,text,text,text,text,text)` | Inserts agent message with caller-supplied sender, receiver, type and content after only module-existence checks | No authenticated caller identity binding; sender spoofing possible at function-logic level |
| `aivault_compute_claim_task(uuid,uuid,integer)` | Claims the next queued legacy compute task, binds caller-supplied node UUID and lease token, updates node/task state | No caller identity or node-secret validation in function body |
| `aivault_compute_create_test_task()` | Inserts a new queued compute-test task | No caller identity, rate limit or quota check in function body |
| `aivault_compute_mark_offline_nodes(integer)` | Marks stale nodes offline and requeues their leased/running tasks | No caller identity or scheduler-role check in function body |
| `aivault_compute_requeue_expired_tasks()` | Requeues/marks failed expired tasks and releases busy nodes | No caller identity or scheduler-role check in function body |
| `aivault_prepare_agent_context(text,text)` | Returns an agent's identity/personality/goals/beliefs/experience/cognitive state and active memories; also updates its runtime state and thought count | No caller identity or agent ownership check in function body |
| `check_ai_security_guard_health()` | Iterates active guards and writes health/takeover state | No scheduler/service-role check in function body |

All above functions are `SECURITY DEFINER`; the catalog confirmed anon EXECUTE for the listed signatures. The code inspection did not invoke them or alter any records. Whether each function is reachable through the live PostgREST API and whether application-level gateways prevent access are **NOT VERIFIED**.

### Important distinctions

- `agent_messages_guard()`, `aivault_novel_author_leaves_reviewers()`, `aivault_novel_review_guard()`, `aivault_presence_guard()`, `aivault_queue_file_index()`, and `aivault_world_chat_guard()` also had anon EXECUTE in the catalog but are attached to database triggers. They must be reviewed separately as trigger functions; do not blindly revoke them without checking trigger execution semantics.
- Some other anon-executable functions are game or public read helpers and require separate data classification.
- This inventory is not yet exhaustive for all overloads or every SECURITY DEFINER routine in every schema. It is the subset matching the reviewed names and function bodies.

### Required remediation

1. Treat these as a separate RPC authorization workstream, not merely a Bridge credential issue.
2. For each RPC, identify legitimate callers (browser, Edge Function, cron/scheduler, database trigger) before changing grants.
3. Bind user-facing RPCs to `auth.uid()` and row ownership; bind workers to server-issued node credentials and leases; bind schedulers to a dedicated server-only role.
4. For operations with no legitimate anon caller, revoke EXECUTE from PUBLIC/anon/authenticated only after confirming the replacement caller and tests.
5. Replace caller-controlled sender identity and owner stamps with server-derived principal identity.
6. Add negative tests for anon, unrelated authenticated users, mismatched node IDs, spoofed sender IDs, and repeated task creation.
7. Do not disable RLS or broadly revoke functions until all first-base dependencies are mapped. No production grants, functions, task rows, agent rows or node states were changed.


## 38. Workflow guard evidence from source-reconciliation PR

A documentation-only update on PR #488 branch `reconcile/deployed-edge-source-20261226` triggered the `Install Dark Star Digital Human` workflow because the current `main` workflow does not yet contain the documentation path exclusion proposed in this PR.

- Run: `51868690565`
- Event: `push`
- Branch: `reconcile/deployed-edge-source-20261226`
- Triggering head: `5341e237d9fd0c1b3e5e3c2322ba880581c2699b`
- Latest observed state: **QUEUED** (no conclusion yet).
- This was a documentation/source-reconciliation push, not a digital-human code change.

This provides direct evidence that the current workflow fires on unrelated documentation pushes. The path-ignore change in this PR is intended to suppress docs-only and workflow-file-only pushes while preserving real code pushes and manual dispatch. Because PR #487 remains unmerged, its guard is not yet active on `main`. Recheck this queued run and verify that it made no unintended commit before treating the behavior as resolved.


### Workflow run 51868690565 final result

The docs-only-triggered `Install Dark Star Digital Human` run completed successfully.

- The installer reported: `avatar (orb version) already installed`.
- The subsequent `git diff --cached --quiet && exit 0` returned before the commit/push commands could execute.
- The PR #488 branch head remained `5341e237d9fd0c1b3e5e3c2322ba880581c2699b`; no workflow-generated commit was created.
- No change was made to `technical-dark-star.html` by this run.

Classification: **CONFIRMED unwanted workflow invocation; no resulting file/branch mutation observed.** The path-ignore proposal in this PR remains unmerged, so the same unrelated-push trigger remains possible on branches based on current `main`.



## 39. Follow-up Actions workflow source verification — 2026-12-26

The complete `.github/workflows` directory on `main` was enumerated again: **63 workflow files**. A focused source review was performed on compute, deployment, backup, avatar, voice, and worker workflows. This is source/configuration evidence; it does not execute any workflow.

### Production deployment entry points

| Workflow | Trigger and guard | Production effect | Finding |
|---|---|---|---|
| `deploy-compute-coordinator.yml` | `workflow_dispatch` plus `push` path filter for `supabase/functions/aivault-compute-coordinator/**`; no branch allowlist in source | Deploys `aivault-compute-coordinator` to project `clcddygkaaqqtsbswgdf` with `--no-verify-jwt` | **ACTIVE / CONFIRMED**; pushes on any branch matching the path can trigger production deployment unless an external control blocks them |
| `deploy-dark-star-reading-report.yml` | `workflow_dispatch` plus push path filter; no branch allowlist in source | Deploys `dark-star-reading-report` to the same production project with `--no-verify-jwt` | **ACTIVE / CONFIRMED**; same branch-scope concern |
| `deploy-dark-star-ebook-ingest.yml` | `workflow_dispatch` plus push restricted to `main` and function/workflow paths | Deploys `dark-star-ebook-ingest`; JWT verification remains enabled | **CONFIRMED** main-only push guard |
| `deploy-ai-gateway-citymem.yml` | Manual only | Downloads live Gateway, refuses if it differs from a specified repository base, then deploys while preserving the observed JWT setting | Manual production deploy; source comparison is a useful guard but still requires operator review |
| `deploy-agent-access-probe.yml` | Manual only | Deploys authorization probe function | Manual production deploy |
| `deploy-aivault-bot-pr.yml` | Manual only | Applies additive SQL and deploys ebook ingest | Manual production DB/function mutation; not a compute deploy |
| `paid-gate-deploy.yml` | Manual only with check/backup/deploy input | Can deploy four TTS/video functions | Manual production deploy; must not be invoked under the zero-cost constraint without separate approval |

The GitHub Actions API reports both compute coordinator and reading-report deployment workflows as **active**. No workflow was triggered, and no deployment was performed during this review.

### Worker and avatar automation

- `android-compute-worker.yml`: push is restricted to Android worker paths; builds an unsigned debug APK with `contents: read`. It does not deploy or register a production compute node.
- `worker-001-bridge-check.yml`: runs local syntax and mock authorization tests only; no real inference.
- `worker-001-real-inference.yml`: manual-only CPU inference using a small Hugging Face model on ephemeral GitHub Actions; it does not persist a worker, deploy a service, or mark a production node active.
- `install-darkstar-avatar.yml`: on main, still runs for broadly scoped pushes except its own workflow file; it has `contents: write` and can commit to the triggering branch. PR #487 adds `docs/**` to paths-ignore on its draft branch only; this mitigation is **NOT ACTIVE on main** until merged.
- `cache-dark-star-avatar.yml`: push trigger is limited to its own workflow file; it downloads a fixed external GLB asset and can commit it to the triggering branch.
- `integrate-dark-star-emotion-avatar.yml`: runs on pushes to `main` and manual dispatch; its job has `contents: write` and can commit changes to the realtime voice loader on main.
- `install-dark-star-realtime-voice-v2.yml`: push trigger is restricted to branch `voice-live-reinstall`; can commit HTML changes to that branch.

### Repository protection visibility

- The repository rulesets endpoint returned an empty list: **no repository rulesets were returned**.
- Reading `main` branch protection returned HTTP 403 `Resource not accessible by integration`. Therefore branch protection settings, required reviews, and deployment/environment protections remain **NOT VERIFIED**. The 403 is a connector permission limitation, not proof that branch protection is absent.

### Decision

1. Do not add a blanket branch condition to production workflows until legitimate release branches and existing operator procedures are confirmed.
2. Before changing deployment triggers, add an explicit reviewed release-branch policy and verify it with a non-production test; do not rely on an undocumented branch-protection assumption.
3. The two active push-triggered workflows deploying with `--no-verify-jwt` remain high-priority candidates for guarded release-only deployment.
4. Keep `install-darkstar-avatar.yml` path-ignore change in PR #487 separate from compute deployment changes; it prevents docs-only noise but is not a production deployment security control.
5. The requested single deploy-workflow end state is still **NOT IMPLEMENTED**. These workflows have different deployment targets and safety semantics; consolidation requires a complete deployment inventory, rollback plan, and explicit release approval.

No workflow file, GitHub setting, secret, production function, database object, or deployment was changed by this review.


## 40. Broader Supabase Management API workflow inventory — 2026-12-26

A second pass over the 63 workflow files identified a broader class of production control paths beyond Edge Function deployment. This section distinguishes a workflow that merely receives the Supabase Management API token from one whose checked-in script visibly issues SQL or deploy commands. The token value was never read.

### Confirmed direct database mutation workflows

The following manual workflows contain direct SQL execution through `https://api.supabase.com/v1/projects/clcddygkaaqqtsbswgdf/database/query`:

- `db-apply-golive-20261101.yml`: applies a fixed list of migrations and upserts quota configuration.
- `db-apply-study-books.yml`: applies the study-books migration.
- `db-fix-study-books-grants.yml`: changes table grants, including revoking anon privileges and granting service_role/authenticated privileges.
- `db-apply-ebook-visibility.yml`: offers check/apply modes; the apply path executes a migration after backup and validation logic.
- `agent-lab.yml`: manual `migrate` and `citymig` modes call `.github/scripts/degree_setup.py` with the production Management API token and private-pages key.
- `mem-acceptance.yml`: manual migration/admin modes call `.github/scripts/degree_setup.py` and `.github/scripts/city_mem_admin.py` with production credentials.

These are production database administration paths even though they do not use `supabase db push`. Their script-level SQL and exact branch/ref behavior should be reviewed before any consolidation or permission reduction.

### Confirmed production function deployment outside the two compute-related workflows

- `video-center.yml` is manual-only and has an explicit `mode=deploy` branch that deploys `dark-star-ebook-ingest` to the first-base Supabase project.
- `deploy-dark-star-ebook-ingest.yml` is the separate main-push/manual deployment path for the same function. This creates duplicate deployment entry points for one function; do not remove either until their operational differences and usage history are reviewed.
- `deploy-ai-gateway-citymem.yml`, `deploy-agent-access-probe.yml`, `deploy-aivault-bot-pr.yml`, and `paid-gate-deploy.yml` remain additional manual production deployment paths with distinct scopes.

### Additional privileged workflows requiring script-level classification

The following workflows pass the production Management API token to scripts or perform privileged data operations. The presence of the token alone does not prove a mutation; each script must be read and classified before changing permissions:

`agent-degree.yml`, `agent-floor.yml`, `agent-lab.yml`, `agent-learn.yml`, `agent-research.yml`, `agent-watch.yml`, `agents-setup.yml`, `degree-audit.yml`, `ebook-private-images.yml`, `import-private-ebook.yml`, `import-public-ebook-json.yml`, `pool-books.yml`, `upload-novel-covers.yml`, `town-weather.yml`, `comm-game.yml`, `city-reading.yml`, `yinxu-e2e.yml`, `db-maint.yml`, `backend-backup.yml`, `db-schema-dump.yml`, `enable-signup-approval.yml`, `publish-private-pages.yml`, and `set-darkstar-pool-key.yml`.

For example, `db-schema-dump.yml` is a manual read-only schema inventory in the inspected source; `publish-private-pages.yml` is manual-only and calls a publisher script with the production token; `national-audit-refresh.yml` has a scheduled data refresh and receives the token, but the inspected workflow comments identify its purpose as public-data refresh rather than function deployment. The scripts still need review to establish their exact write scope.

### Deployment architecture implication

The desired "one deploy workflow" should mean one governed production release entry point, not deleting all other workflows. CI, tests, backup, read-only audit, data ingestion, and manual DB maintenance are different operation classes and should remain separate unless their function is explicitly consolidated with equivalent approvals and rollback safeguards.

Proposed release boundary:
1. One protected production release workflow with explicit approved ref, required environment approval, least-privilege deploy credentials, pre-deploy source/version comparison, and post-deploy health verification.
2. Separate CI/test workflows with no production credentials.
3. Separate read-only audit/backup workflows with read-only credentials where supported.
4. Separate DB migration workflows requiring a migration plan, pre-change backup, transaction/rollback strategy, and owner approval.
5. No push-triggered production deploy from arbitrary branches; validate release-branch enforcement in a non-production test before modifying existing triggers.

No workflow was run, no SQL was submitted, and no database grant, migration, function, secret, or production deployment was changed by this inventory.


## 41. Script-level review of privileged workflow entry points — 2026-12-26

This review reads the checked-in Python scripts on `main` and the corresponding workflow input-to-script mappings. It is source analysis only. No workflow was dispatched, no script was executed, no SQL was submitted, and no secret value was read. The exact Supabase project reference embedded in these scripts is the first-base project `clcddygkaaqqtsbswgdf`.

### Confirmed write-capable script paths

| Workflow / script | Triggered branch and effective scope | Confirmed operations in source | Classification |
|---|---|---|---|
| `mem-acceptance.yml` → `degree_setup.py` + `city_mem_admin.py` | Manual `step=admin` invokes `degree_setup.py` with `STEP=memgetmig`, then invokes `city_mem_admin.py` unconditionally | Applies the `aivault_mem_get` migration; the city memory script retrieves the service-role API key through the Management API, calls `aivault_mem_write`, `aivault_mem_subscribe`, and conditional `aivault_mem_solve` / `aivault_mem_verify` RPCs. It also calls the AI Gateway for agent responses and runs returned code in a Docker container configured with `--network none`, `--read-only`, memory/CPU/PID limits, and dropped capabilities. | **CONFIRMED production DB writes + AI Gateway calls.** The `admin` label understates its operational scope. |
| `agent-lab.yml` → `degree_setup.py` | Manual `step=migrate` maps to `STEP=labmig`; `step=citymig` maps to `STEP=citymig`. Both use the production Management API token. | `labmig` applies two lab/standing-order migrations. `citymig` applies the city phase-one migration. The ordinary `run` path instead calls `lab_run.py`; it does not pass through these `degree_setup.py` migration branches. | **CONFIRMED production migration paths;** keep separate from sandbox experiment execution. |
| `publish-private-pages.yml` → `publish_private_pages.py` | Manual only; caller-supplied `src_ref` defaults to `d641049` | Executes `20261016190000_aivault_private_pages.sql`; builds private page HTML from the selected source ref; upserts HTML into `public.aivault_private_pages` by slug, replacing existing HTML on conflict. Then reads policies and role visibility. | **CONFIRMED production schema + private HTML writes.** The selected source ref is an operator-controlled input and should be pinned/reviewed. |
| `enable-signup-approval.yml` → `enable_signup_approval.py` | Manual only; input `step` supports `owner`, `migrate`, `test`, `confirm`, `all`; default is `owner` | `owner` updates the configured owner user's `app_metadata.role=owner` and `approved=true`; `migrate` applies signup-approval migration; `fix` (script-supported path) changes `auth.users.banned_until` rows equal to infinity; `test` creates a temporary auth user, obtains an owner magic-link session for the test, calls the signup-approval feature, and deletes the temporary test user; `confirm` patches Auth config `mailer_autoconfirm=false`; `all` combines owner/migration/test/confirm operations. | **CONFIRMED Auth admin/config mutation capability.** This is account-control functionality, not merely a test workflow. |
| `video-center.yml` → `video_center.py` | Manual only; `mode=deploy` uses a separate Supabase CLI deploy step; other modes call the script | `migrate` applies two video-center migrations. `ingest` downloads source media, processes frames/audio, upserts `aivault_video_assets`, deletes prior segments for that asset, inserts new segments, and upserts district access rows. `accept` writes QA evaluation rows to `aivault_video_learning`; optional Gemini spot-check calls the existing function path. `probe` calls the watch probe action. | **CONFIRMED DB mutation paths and separate production function deploy path.** Ingest/accept are data operations, not deployment. |

### Important distinction for `degree_setup.py`

The script is a multi-purpose administrative runner; its whole source must not be treated as the action performed by every workflow invocation. The reviewed workflow mappings select specific `STEP` values. Across its available branches, the script contains:
- Migration and data-write branches for exam banks, learning-source, special-study, lab, standing orders, city, roster, communication, shared memory, ANCN, replication, and related objects.
- Optional pg_cron/pg_net setup, Vault secret creation/update for the cron caller, and scheduled job creation.
- Data updates and RPC/function calls for learning, exam cycles, peer review, and special-agent workflows.
- Encrypted database exports to workflow artifacts/files.
- Temporary load-test schemas created and dropped by the test branch; the script also contains explicit `DROP SCHEMA ... CASCADE` cleanup for those named temporary schemas.

These capabilities are **CONFIRMED in source**; whether a given branch is reachable through a particular workflow input must be checked against that workflow's exact `STEP` mapping. No such branch was executed during this review.

### Risk and control implications

1. Split the `mem-acceptance.yml` `admin` path into separately named and separately approved operations: migration, memory write/solve/verify acceptance, and AI Gateway evaluation. Do not label the combined path as a generic admin/test action.
2. Require an explicit protected environment approval for Auth owner-role changes, Auth configuration changes, private-page publishing, and production migrations. Do not run these paths from an arbitrary source ref.
3. For `publish_private_pages.py`, validate and pin the source commit SHA, produce a before/after slug manifest, and retain a recoverable encrypted snapshot before any upsert.
4. For `video_center.py`, the segment deletion is scoped to the selected asset ID, but still replaces that asset's previous segment set. Require asset identity, expected prior version/hash, and an ingest rollback/snapshot before production ingestion.
5. Keep the temporary-schema destructive cleanup confined to generated test schema names and enforce an allowlist; never broaden cleanup to shared/public schemas.
6. Continue to avoid reading or printing Management API tokens, service-role keys, private-pages keys, or generated access tokens. Workflow logs must mask any runtime-derived credentials.

### Review status

- Script source fetched from `main`: `degree_setup.py` blob `c8631c1ed2134d04681f5bc7a57aaeb7682e6517`; `city_mem_admin.py` blob `d27cffe08c6e916bd155cb53607d02610d54b79e`; `publish_private_pages.py` blob `f7ff29d6415373bbe4344944d4017ee0b9d01467`; `enable_signup_approval.py` blob `515e7c3a4c5ccc2cebd443fa2c311ad8e72a1261`; `video_center.py` blob `5af76578d3d816b69cdb4c9b03585ece75f2efdd`.
- Corresponding workflow source mappings reviewed for `agent-lab.yml`, `mem-acceptance.yml`, `publish-private-pages.yml`, `enable-signup-approval.yml`, and `video-center.yml`.
- This is a focused review, not a complete audit of every Management API-token-bearing workflow or every called Edge Function/RPC implementation. Caller-side authorization and server-side RPC policy/function bodies remain separate review items.
- No changes were made to production Supabase, Auth, Edge Functions, GitHub Actions settings, or the second-base repository.


## 42. Additional first-base data, private-page, backup and secret workflows — 2026-12-26

A further source pass reviewed the next group of workflows and their scripts on `main`. No workflow was run. No SQL, Storage operation, secret update, backup export, or deployment was performed.

### Findings by operation class

| Workflow / script | Trigger and input boundary | Confirmed effect | Classification |
|---|---|---|---|
| `agent-floor.yml` → `agent_floor_setup.py` | Manual only. The `step` input is free text and is passed directly as comma-separated `STEP`; the script has no global allowlist for step names. | Reachable branches include migrations, service-role grant migration, private-page backup/restore, decrypt-and-publish of `agent-floor`, updates to `agent-collaboration` HTML/embed, town migration, seed/cycle/test actions, and encrypted data dump. The workflow uploads the encrypted dump artifact when `step` contains `dump`. | **CONFIRMED high-privilege multi-operation runner.** A free-form input can select multiple branches in one run; the description is not an enforcement boundary. |
| `agent-degree.yml` → `degree_setup.py` | Scheduled and manual. Manual `step` is free text and passed to the script; the workflow also passes `mode`, `n`, and `minutes`. | The scheduled default is `cycle`; manual callers can select any script branch by supplying `STEP`. The script includes migration, data write/update, cron/Vault setup, encrypted dump, test-schema creation/drop, and AI/agent action branches. | **CONFIRMED broad privileged runner;** exact per-run effect is input-dependent. |
| `agent-learn.yml` → `degree_setup.py` | Scheduled every 10 minutes and manual. The workflow hardcodes `STEP=learnround`. | Calls the existing `dark-star-ebook-ingest?feature=degree` function with a service-role key retrieved in-job, requesting `learn_round`; optional force flags change learning-source selection. | **CONFIRMED recurring production learning/data operation.** Provider spend/quota behavior was not tested and remains NOT VERIFIED. |
| `agents-setup.yml` → `agents_setup.py` | Manual; free-text `step`, default `all`. | `all` runs migration, decrypts and upserts private-page HTML, updates the collaboration page link, then performs agent seed/test paths. Test path creates and deletes a temporary Auth user. | **CONFIRMED combined schema/private-page/agent setup path.** Split before routine use. |
| `backend-backup.yml` → `backend_backup.py` | Manual only. | Exports non-system schema catalog, all public tables (including fallback SQL export where PostgREST is denied), Auth admin user records, Storage bucket metadata and object bytes, and deployed Edge Function source. Workflow encrypts the resulting archive to the repository backup public key, removes the plaintext working copy, and uploads a one-day artifact. | **CONFIRMED broad read/export capability;** encrypted artifact path is intentional. Public-key fingerprint pinning and artifact access controls were not verified. |
| `db-maint.yml` → `ops/db-maint/run.py` | Manual; `step` is a free-text key, `confirm` accepted but not used by the current script. | Current script registry contains only `health`, which reads project/health metadata and runs `SELECT 1`. Unknown step names fail at `STEPS[STEP]()`; no destructive step is currently defined in the fetched script. | **CONFIRMED read-only as currently checked in.** The unused `confirm` field is not a destructive-operation safeguard. |
| `import-private-ebook.yml` → `import_private_ebook.py` | Manual; source encrypted payload path and template ebook ID are caller inputs. | If target ebook ID is absent, clones a row from the chosen template; deletes all existing page rows for the target ID; inserts the supplied page payload in batches; updates target totals. | **CONFIRMED destructive replacement of target ebook pages.** No in-script owner/visibility/template-visibility assertion or automatic pre-import backup was found. |
| `import-public-ebook-json.yml` → `import_public_ebook_json.py` | Manual; JSON source path and template ID are caller inputs. | Inserts or updates the target ebook metadata, deletes all existing page rows for the target ID, then inserts supplied pages in batches. | **CONFIRMED destructive replacement of target ebook pages.** No automatic pre-import backup or transaction spanning the multiple Management API calls was found. |
| `ebook-private-images.yml` → `ebook_private_images.py` | Manual; caller selects ebook ID and `members` or `owner` mode. | `members` creates/forces the `ebook-private` bucket private, adds a Storage SELECT policy for role `authenticated` scoped to the whole bucket, uploads images, rewrites page markers and clears cover URL. `owner` checks the book is already `visibility='owner'` and `owner_id=OWNER_ID`, decrypts a supplied archive, uploads to `ebook-owner`, rewrites image markers and clears cover URL. | **CONFIRMED Storage and ebook data mutation.** The members policy means any authenticated user meeting the role condition can read objects in that bucket; it is not per-member or per-book isolation. Owner mode has stronger row checks. |
| `pool-books.yml` → `pool_books.py` | Scheduled every 3 hours and manual; manual `step` is free text. | `migrate` applies two migrations; `books` imports the pool bookshelf; `anthology` writes curated/attributed content; `put_book` deletes chapters beyond the new chapter count for the same pool-book ID before inserting/updating current chapters. | **CONFIRMED scoped pool-book writes/deletion.** The script comments distinguish this bookshelf from user ebooks; preserve that separation. |
| `set-darkstar-pool-key.yml` | Manual only; reads repository secret `DARKSTAR_POOL_KEY`. | Runs Supabase CLI `secrets set DARKSTAR_POOL_KEY=...` against first-base project and confirms only that the secret name exists in the listing. | **CONFIRMED production secret write/rotation capability.** The secret value was not read or printed. |

### Additional control findings

1. **Free-form step inputs are not allowlists.** `agent-floor.yml`, `agent-degree.yml`, `agents-setup.yml`, and `pool-books.yml` pass operator input into scripts that branch on `STEP`. Replace free text with enumerated choices where possible, and add script-side allowlists so workflow UI changes cannot silently expose new branches.
2. **Separate publish and restore from routine learning.** Agent-floor private-page publication, collaboration HTML mutation, service-role grants, and restore operations should each have their own explicit reviewed operation and pre-change backup.
3. **Ebook imports need atomicity and identity checks.** Validate target ID, visibility, owner, and template visibility before any delete; create a recoverable snapshot; stage the full page payload; and perform replacement atomically (or with a versioned staging table and final swap). A multi-request delete-then-insert sequence can leave partial or empty page sets if a later batch fails.
4. **Storage access policy needs product-intent review.** The current `ebook-private` policy is bucket-wide for `authenticated`, not per-user membership. Do not change it until current readers and product semantics are mapped; mark the actual scope clearly in UI and documentation.
5. **Backup is sensitive even when encrypted.** Pin and verify the expected backup public-key fingerprint, restrict who can dispatch/read artifacts, keep retention short, and test restore integrity in an isolated environment. The backup currently includes Auth user records and broad private data, so it must never be uploaded in plaintext or logged.
6. **Secret rotation needs a controlled process.** `set-darkstar-pool-key.yml` should require an approved environment and a documented rotation/rollback sequence. Never echo the key or expose it in CLI output.
7. **Do not overstate db-maint risk.** Its current checked-in step registry is health-only. Reassess if additional steps are added; the workflow's unused `confirm` input currently enforces nothing.

### Source evidence and limits

- `agent_floor_setup.py` blob `760ac6bda247ff2aec930a247f1069e57a1de299`; `agents_setup.py` blob `75e9e01f750fc6a4bb35ec795f4b6615134438f8`; `backend_backup.py` blob `62c246051c414cccd4238e995661bc6ff70f08d8`; `ops/db-maint/run.py` blob `d98c700e242b964376a6cb26db24e0c4fae04edd`.
- `import_private_ebook.py` blob `b91af4abeae5d1cc8282c46ffec6b5afcfa551bc`; `import_public_ebook_json.py` blob `f094b2f2d65a900c8c2059c96c1c4c93b887e7fa`; `ebook_private_images.py` blob `fe14aaf5ac01e084e5c2f53d2877dab1e875de85`; `pool_books.py` blob `01031202b9397a4ced5bdbfe5582a462d53ffdcd`.
- `agent-floor.yml`, `agent-degree.yml`, `agent-learn.yml`, `agents-setup.yml`, `backend-backup.yml`, `db-maint.yml`, `import-private-ebook.yml`, `import-public-ebook-json.yml`, `ebook-private-images.yml`, `pool-books.yml`, and `set-darkstar-pool-key.yml` were fetched from `main` and their workflow/script mappings reviewed.
- This remains a source-level review. Runtime secrets/configuration, artifact permission settings, actual Storage policies on the deployed project, and the called function/RPC implementation were not modified or fully revalidated in this pass.
- No second-base repository was accessed or changed.


## 43. Scheduled research/reading/weather and Yinxu E2E workflow review — 2026-12-26

This pass reviewed the workflow inputs, scripts, and the relevant checked-in `dark-star-ebook-ingest` Yinxu authorization/deletion branch. Source analysis only; no workflow dispatch, AI request, media download, SQL, Storage write, or account creation occurred.

### Confirmed scheduled and manual operations

| Workflow / script | Schedule / caller input | Confirmed operation | Classification |
|---|---|---|---|
| `agent-research.yml` → `research_run.py` | Scheduled at minutes 19 and 49 each hour; manual `minutes` and optional `dump` | Fetches the first-base `service_role` key through Management API, calls `dark-star-ebook-ingest?feature=research` with `seed`, repeatedly calls `run(n=2)`, then `status`. Optional dump uses Management API SQL to export research task rows and encrypts the output to a GPG artifact. | **CONFIRMED recurring privileged research/AI workflow.** Exact provider/model usage and spend are not established by this caller source; the workflow comment does not prove zero cost. |
| `agent-watch.yml` → `watch_video.py` | Daily scheduled; manual `idx` and `minutes` | Retrieves service-role key; calls `feature=degree` actions `watch_probe` and `watch_cap`; if allowed, downloads a selected listed video, extracts audio and frames with ffmpeg, calls `watch_asr`, optionally reads cached video segments, calls `watch_frame` for uncached frames, then writes a `watch_note`. Temporary media files are removed at context exit. | **CONFIRMED media processing and privileged function calls.** Daily cap is an application-level guard; its enforcement and provider billing/quota were not independently tested. |
| `city-reading.yml` → `city_reading.py` | Scheduled at minutes 7 and 37 each hour; manual | Retrieves service-role key; reads pool-agent/lock/course state; fetches arXiv abstracts and GitHub repository READMEs; writes reading locks to `aivault_floor_state`, inserts `aivault_pool_agent_learning` rows when below the configured DB-size cap, and calls `aivault_mem_write` for shared public-layer notes. | **CONFIRMED recurring production DB writes and shared-memory writes.** The code uses extractive summarization rather than an LLM in this path; no model token usage is claimed by this script. |
| `town-weather.yml` → `town_weather.py` | Scheduled at minutes 11 and 41 each hour; manual | Applies the checked-in weather migration on every run, reads the previous weather row, fetches JMA typhoon data and optionally CWA data when the CWA key exists, then upserts `public.aivault_town_weather(id=1)`. | **CONFIRMED recurring migration invocation and one-row data upsert.** Actual DDL effect depends on migration contents/idempotency; this pass did not execute it. |
| `upload-novel-covers.yml` | Manual only; no runtime path input | Links Supabase CLI to the first-base project; iterates repository JPG files; checks public `novel-covers` object URL and skips objects returning HTTP 200; uploads missing files to `novel-covers`; lists bucket contents. | **CONFIRMED Storage upload capability, additive/skip-existing behavior in source.** No delete or overwrite path was found in this workflow. |
| `yinxu-e2e.yml` → `yinxu_e2e.py` | Manual only. `step` is a plain string input (not an enforced choice); `arg` selects IDs. Description lists `ebooks/direct/tts/all/compile/audio/warm/diag`. | For all steps except `ebooks`, creates a temporary Auth user with `app_metadata.role=admin` and `approved=true`, obtains a user JWT, calls the Yinxu feature, and deletes the temporary user in `finally`. The script also implements a `STEP=delete` branch that calls `action=delete_book` for every comma-separated ID in `ARG`, although `delete` is omitted from the workflow's documented step list. | **CONFIRMED hidden destructive branch reachable through the free-text input.** Yinxu server code independently checks the temporary user's owner/admin role before deleting novel packages. |

### Yinxu deletion scope and authorization

The checked-in `yinxu.ts` implementation confirms:
- `me()` validates the supplied JWT by calling Supabase Auth `/auth/v1/user` and derives `owner` from `app_metadata.role`.
- `delete_book` separately requires `u.owner`; otherwise it returns `403 OWNER_ONLY`.
- The delete action removes the requested Yinxu package from the Storage `index.json` and removes the corresponding `books/<id>.json` object(s), including descendant packages whose `parent_id` points to the deleted package.
- This Yinxu package deletion is **not the same operation** as deleting a source row from `dark_star_ebooks`; the inspected branch deletes the Yinxu package index/object data.
- The workflow input is a free string despite its human-readable description. Thus the unlisted `delete` branch can be selected by an operator who dispatches the workflow with that value. The temporary admin account makes the server-side owner check pass during the test.

Controls:
1. Change `step` to an explicit `choice` input and add a script-side allowlist. Keep destructive `delete` out of the general E2E workflow; if required, use a separate deletion workflow with an exact target confirmation and pre-delete export.
2. Add a target allowlist for E2E-created demo package IDs; never allow arbitrary production IDs through `ARG`.
3. Keep the temporary admin account narrowly scoped and time-limited. Verify creation, role assignment, JWT issuance, and cleanup as a single lifecycle; alert if cleanup fails.
4. Ensure every scheduled research/watch/read/weather workflow has a documented owner, expected write set, stop switch, retention rule, and cost/quota ceiling.
5. For `town-weather.yml`, separate schema migration from the recurring data refresh. Apply DDL once through the governed migration path, then keep the scheduled job limited to data upsert.
6. For `city-reading.yml`, document that its "no-LLM" claim applies only to the extractive reading summarizer; it still performs privileged shared-memory and learning-record writes and external HTTP retrieval.
7. For `agent-watch.yml` and `agent-research.yml`, verify downstream feature handlers, provider selection, daily caps, and free-tier status before classifying them as zero-cost.

### Source evidence and limits

- `research_run.py` blob `137683c51f84c08689f4f108ef779414279383ab`; `watch_video.py` blob `3d9cac53ae73b0f7a2d8fcab3413e38eb6309be8`; `city_reading.py` blob `6dfd19700a63fed34b3adfac5431dfe0a25a4085`; `town_weather.py` blob `9a6c9b427417da27c954de12fafec178e00521b8`; `yinxu_e2e.py` blob `b9c4053cb12613364739b95ed1e271b4d7c529d3`.
- `yinxu.ts` blob `6f555a4a77dd412fdd69a4a53daac4cc80901e31`; `dark-star-ebook-ingest/index.ts` blob `46cfdb9e1a2630597ed6d73ac510c7ea591d0bbb`.
- Workflow sources `agent-research.yml`, `agent-watch.yml`, `city-reading.yml`, `town-weather.yml`, `upload-novel-covers.yml`, and `yinxu-e2e.yml` were fetched from `main` and mapped to their scripts.
- No workflow ran. No model/provider request was sent. No temporary user, data row, object, or secret was created/changed by this audit.
- Provider billing, actual current secret presence, deployed runtime equality with checked-in source, and the weather migration's live effect remain **NOT VERIFIED**.


### Downstream handler verification for research and video-watch paths

The downstream feature handlers were also inspected, so these two workflows are no longer classified from caller code alone:

- `research.ts` calls the shared `callModel` function for actual research/design outputs and records the returned model and usage on task rows. Its source comment describes Groq free-tier use and model training as a separate host-side process; this is a source claim, not proof of current provider account billing or quota availability. **CONFIRMED model inference and database writes; actual monetary charge NOT VERIFIED.**
- `degree.ts` routes every `watch_*` action through an owner/service-role check before calling the watch handler.
- `watch.ts` confirms the video-watch path uses Groq audio transcription and Groq image/vision calls; `watch_note` then calls `callModel` and writes a `aivault_pool_agent_learning` record with model/usage metadata. Its daily cap defaults to 3 videos and is checked in the handler. The separate `watch_spot` branch uses Gemini, a DB counter RPC, and a separate daily cap, but `watch_video.py` does not call `watch_spot` in the inspected flow.
- Thus `agent-watch.yml` is **not a zero-inference / no-provider workflow**. The default video path makes real model calls; the caller's daily cap and the handler's cap are controls, not evidence that a provider is free or that quota is guaranteed.
- `floor.ts` shows a model-call budget guard and Groq-first path for its shared `callModel`; this does not prove a zero-dollar outcome. Fallback behavior and the actual account's provider entitlement remain runtime-dependent.

Additional source refs: `research.ts` blob `e9530c2daf14412b86582b9cc569952c9552c499`; `degree.ts` blob `89a068dd53b3d1bfa96d7014867e385a8c0eaacb`; `watch.ts` blob `47fb898d1429bfa7f06552a93faa1d82864fabbe`; `floor.ts` blob `642ecc5983af99f884a07e28d81242c38864a013`.


## 44. Communication-game, audit exports and National Audit database loader — 2026-12-26

### Communication game is not an offline-only workflow

`comm-game.yml` is manual-only and runs a local Docker test harness, but its Python runner first retrieves the production `service_role` key and calls `dark-star-ebook-ingest?feature=degree` with `comm_game_turn`. The downstream `degree.ts` handler requires the owner/service-role identity and dispatches to `commGameTurn` in `comm.ts`. That implementation calls the shared `callModel` for each participating agent and writes/updates:
- communication project, group, group-member and project-memory rows during game initialization;
- message acknowledgements and agent memory during each turn;
- proposed merges and project files/versions through the collaboration flow;
- model name and token usage in the returned run results.

The Docker container is used to test generated game code; it does **not** make the AI turn or database side effects offline. **CONFIRMED real model inference and production database writes.** Provider monetary charge remains NOT VERIFIED.

### Audit exports and schema dump

| Workflow / script | Confirmed behavior | Classification |
|---|---|---|
| `degree-audit.yml` → `degree_audit.py` | Runs read-only Management API SQL queries over pool-agent degree/learning/exam answers, lab experiment details (including code/test lengths and hashes), special exam answers and related audit fields. Writes a local JSON report, encrypts it with the checked-in public key, then uploads a two-day artifact. | **CONFIRMED read-only database export containing sensitive operational/learning records.** Not a DB mutation workflow; artifact confidentiality and public-key fingerprint validation still need verification. |
| `db-schema-dump.yml` | Runs read-only Management API queries for public columns, constraints, indexes, RLS flags, policies and public function definitions; uploads the JSON schema artifact. It does not select table row data in the inspected SQL. | **CONFIRMED schema-only read path** (function definitions/policies are still security-sensitive metadata). |
| `national-audit-refresh.yml` → `load_supabase.py` | Weekly scheduled and manual. Fetches/parses/validates official public-source files, commits changed `data/national-audit/` files to the triggering branch, then runs `load_supabase.py --apply` against first-base project when the Management API token is present. | **CONFIRMED Git write + production DB import path.** This is not merely a Pages deploy and not purely a local data-refresh task. |

### National Audit loader data-integrity risk

The loader builds SQL files in this order:
1. `00_datasets.sql`: upserts dataset metadata, then deletes all `national_audit_parsed_rows` for the set of dataset IDs being refreshed.
2. One or more `rows_XXXXX.sql` files: inserts parsed rows in batches.
3. `zz_findings.sql`: upserts official findings by `subject_key`.

The script submits each file as a separate Management API `/database/query` request. There is no encompassing transaction across the full sequence. Therefore, if a later row batch or findings request fails after step 1, the old parsed rows may already have been deleted and the replacement may be partial. This is a **CONFIRMED partial-refresh failure mode in the script structure**, not evidence that such a failure has occurred.

Required controls before relying on scheduled production refresh:
- Stage all new parsed rows under a refresh/version ID and validate expected dataset counts/hashes before touching the live set.
- Use one database transaction or a staging-table + atomic swap/RPC to replace parsed rows.
- Keep the previous version available for rollback; do not delete live rows before the replacement batch is complete and validated.
- Separate repository commit and production DB apply approvals, or at minimum ensure DB failure does not leave a misleading successful data-refresh commit.
- Restrict the workflow's `contents: write` permission and ensure its branch target is the intended protected branch.

### Remaining limits

- `comm.ts` blob `73c89479e254b7f48e4076eba6c7b66f3e213616`; `degree_audit.py` blob `2c190954e6aa58bcc427149c8d84d058cfdd43af`; `load_supabase.py` blob `336c66217678de61e3d27cbfa7e49cbe24b08004`.
- Workflow sources `comm-game.yml`, `degree-audit.yml`, `db-schema-dump.yml`, and `national-audit-refresh.yml` were reviewed from `main`.
- The actual protected branch configuration and whether this workflow's `git push` is constrained by branch protection remain NOT VERIFIED; prior repository rulesets query returned no rulesets, while branch-protection API access returned 403.
- No model request, SQL, Git push, artifact upload, or workflow dispatch was performed during this review.


## 45. Recurring agent-degree / agent-learn schedules and hidden degree_setup branches — 2026-12-26

### Scheduled runtime effects

| Workflow | Schedule | Exact checked-in path | Classification |
|---|---|---|---|
| `agent-degree.yml` | Every hour at minutes 22 and 52 | Default `STEP=cycle`; obtains service-role key and calls `feature=degree` action `cycle` with default `N=4`. If no mode is supplied and placement auto is enabled, it queries unplaced agents and can switch to `mode=place`. | **CONFIRMED recurring model inference + production writes.** The degree handler writes exam answers/placement results and records model/usage. |
| `agent-learn.yml` | Every 10 minutes | Hardcodes `STEP=learnround`; `degree_setup.py` calls `feature=degree` action `learn_round` with default `N=8`, forwarding optional force-video/ebook/self-development flags. | **CONFIRMED recurring model-assisted learning + production learning-record writes.** Handler code documents learning locks and daily token limits; actual current provider billing remains NOT VERIFIED. |

The degree handler's `cycle` path alternates learning and exams, and gives placement priority when unplaced agents remain (unless the relevant switch is disabled). Exam/placement rows include the model and usage fields. The `learn_round` path delegates to `learnOne`, which searches for candidate sources, fetches a page, calls `callModel`, and inserts a learning row with model and usage metadata.

### Hidden operator-selectable branches

The `agent-degree.yml` manual `step` input is plain text, not an enforced GitHub `choice`. It is passed directly to `degree_setup.py`, which parses comma-separated step names. The visible description (`migrate,cycle,stats,dump,weekly`) is therefore not an allowlist. Additional script-supported branches include:
- `pgcron`: creates `pg_cron` and `pg_net` extensions if absent; creates or updates a Vault secret named `aivault_cron_sr` containing the service-role key; creates scheduled `aivault-learn10` and `aivault-place` HTTP jobs.
- `vcorder` / `rvorder`: inserts long-term standing orders if absent.
- `commmig`, `memmig`, `ancnmig`, `repmig`, `rep2mig`, `rep3mig`, `labmig`, `specialmig`, `spmig`, `citymig`, `rostermig`, `videomig`, `memgetmig`, `notifymig`, `hviewmig`, `countsmig`: applies the corresponding SQL migrations.
- `ancnload` and the replication dry-run branch create temporary schemas and later drop them with `CASCADE`; these are test-only operations but are still DDL on the production database.
- `watchfix` updates historical video-learning titles.
- `dump` exports learning records and exam answers to an encrypted artifact.

These are **CONFIRMED code paths reachable through the workflow's free-text input**; no branch was invoked in this review. The workflow should use a strict enumerated input and the script itself must reject unapproved step names. High-impact branches (`pgcron`, migrations, grants, standing-order changes, destructive schema cleanup) should be split into separate protected workflows with explicit review and rollback.

### Controls for recurring AI workload

1. Publish a per-workflow maximum requests/tokens/time budget and a clear stop switch; do not treat a model's nominal free tier as a guaranteed zero-cost entitlement.
2. Keep schedule concurrency and app-level quota controls, but add an aggregate cross-workflow budget because `agent-degree`, `agent-learn`, `agent-research`, `agent-watch`, and `comm-game` share provider infrastructure and may compete for the same limits.
3. Separate scheduled runtime steps from migrations and pg_cron/Vault configuration. The routine scheduled path should not have access to migration-only capabilities.
4. Restrict workflow permissions and require a protected environment for every schema, Vault, or cron change.
5. Add a script-side `STEP` allowlist, reject unknown values before retrieving the service-role key, and validate `N`, `minutes`, and `mode` against bounded numeric/enumerated values.

Source refs: `degree_setup.py` blob `c8631c1ed2134d04681f5bc7a57aaeb7682e6517`; `agent-degree.yml` blob `19a514c70d7cdbf7e69082926a398220f582b42f`; `agent-learn.yml` blob `342d913222cb0291378935de2a86bd343ead3fa8`; `degree.ts` blob `89a068dd53b3d1bfa96d7014867e385a8c0eaacb`.

## 46. Live deployed Edge Function authorization review — 2026-12-26

This section is based on the current Supabase Management API function inventory and the deployed function source returned for the first-base project. It is not inferred from GitHub source alone. No endpoint was invoked, no test account or task was created, and no database rows were read through the public API.

### Inventory baseline

- Project `clcddygkaaqqtsbswgdf` reports `ACTIVE_HEALTHY`, PostgreSQL 17.6.
- Supabase reports 109 active Edge Functions: 60 with `verify_jwt=true`, 49 with `verify_jwt=false`.
- `verify_jwt=false` is a gateway configuration fact, not by itself proof of an authorization flaw. Webhooks and functions with explicit application-level authentication may correctly require it.
- Source checks below distinguish a verified handler guard from a missing guard in the deployed code inspected. External gateway/network restrictions and live exploitability were not tested.

### High-priority deployed handler findings

| Function | Deployed version / gateway setting | Source-confirmed behavior | Assessment |
|---|---|---|---|
| `dark-star-learning-monitor` | v32 / JWT off | GET `/events` selects and returns up to 200 rows from `dark_star_learning_monitor_events`; POST `/task` inserts an event using a Service Role client, then forwards a task request upstream. The inspected handler has no user-token or custom-secret check. | **P1 — unauthenticated read/write path in handler.** Potential disclosure of learning request content and operational events; possible task-submission abuse. |
| `dark-star-compute` | v32 / JWT off | GET `/status` and GET `/task/:id` return compute status; POST actions include `test`, `task.create`, `task.status`, and `mesh.status`. The function constructs a Service Role Supabase client. The inspected request handler contains no caller authentication check before routing. Coordinator secret is attached only when configured. | **P1 — unauthenticated compute task creation/status path in handler.** The downstream Coordinator v64 also has the separately documented missing caller-auth gate. |
| `technical-dark-star-live-memory` | v30 / JWT off | Accepts WebSocket upgrades without checking an Authorization bearer token or application secret. It uses a Service Role client to find/create the fixed Dark Star agent conversation, load up to 1,000 messages, and persist user/assistant turns. The caller supplies `topic_id` and optional `conversation_id`; the code checks that the conversation matches the supplied topic and fixed agent ID, but does not bind it to an authenticated user. | **P1 — conversation confidentiality and write-integrity risk.** Topic/conversation matching is not user ownership authorization. |
| `technical-dark-star-voice-session` | v54 / JWT off | POST actions `start`, `turn`, and `end` use a Service Role REST client. `turn` inserts a turn for the caller-supplied session ID; `end` updates the caller-supplied session ID. No user JWT or session ownership check appears in the inspected handler. The `token` action returns a relay URL and no bearer token. | **P1 — session/turn integrity risk.** A caller may attempt to write to or end another session if its ID is known. |
| `aivault-file-indexer` | v34 / JWT off | Handler checks a fixed indexer credential embedded as a source-code constant, then uses Service Role to download Storage objects and upsert `aivault_file_assets`. It accepts caller-supplied `user_id`, `bucket_id`, and `storage_path`; its path check only tests that the path begins with `user_id + "/"`. | **P1 — static credential in deployed source and weak identity binding.** Do not repeat or reuse that credential; rotate it after replacing the hard-coded design with a secret-backed, per-user or signed internal invocation. |
| `aivault-ai-avatar-generation` | v27 / JWT off | POST handler fails closed when its internal secret is absent or does not match. It then uses Service Role for avatar state and calls the AI Gateway / image-generation function. | **Guard confirmed in source.** Preserve the fail-closed check. Its downstream Gateway header is conditional, so it depends on the Gateway's own gate configuration already documented in this report. |
| `aivault-bridge-receiver` | v4 / JWT off | POST `/poll` requires a Vault-backed `FIRST_BASE_RECEIVER_CONTROL` value and separately retrieves a bridge agent token from Vault before polling and acknowledging messages. | **Custom-auth guard confirmed.** Keep JWT off only while the Vault-backed control remains mandatory and fail-closed. |
| `aivault-identity-gateway` | v31 / JWT off | Non-health identity-state action requires Bearer token and validates it against Supabase Auth `/auth/v1/user`; reads owner state with Service Role only after successful user validation. | **Custom user-auth guard confirmed.** |
| `line-webhook-relay` | v9 / JWT off | Webhook POST validates LINE HMAC signature before inserting the raw event; the separate polling path uses a relay secret. | **Webhook-specific authentication confirmed.** |
| `technical-dark-star-live-voice-v2` | v45 / JWT off | Handler extracts a bearer token and calls Supabase `auth.getUser(token)` before starting the live session. | **User-auth guard confirmed for the inspected live-session path.** |
| `dark-star-memory` | v34 / JWT off | Requires a configured internal secret and rejects requests when it is missing; compares the supplied internal header/bearer token before memory routes. | **Fail-closed custom-auth guard confirmed.** |
| `dark-star-image-generation` | v50 / JWT off | Current deployed POST handler returns `ZERO_SPEND_POLICY_BLOCKED` before provider execution. A later internal-secret check is conditional, but the unconditional early block currently prevents the generation path from running. | **Current POST path is blocked by zero-spend policy.** Do not remove that early block as part of an auth-only change. |

### Remediation order and compatibility requirements

1. **First isolate and stop unauthenticated privilege use** in `dark-star-learning-monitor`, `dark-star-compute`, `technical-dark-star-live-memory`, and `technical-dark-star-voice-session`. Before changing behavior, inventory every first-party page, Edge Function, worker, and scheduled workflow caller and determine whether each sends a user JWT, service credential, or no credential.
2. Replace public Service Role endpoints with one of two explicit models:
   - user-facing operations: validate Supabase user JWT with `auth.getUser(token)`, then enforce row ownership for every conversation/session/task; or
   - internal service operations: require a dedicated per-service secret or signed short-lived assertion, stored only in Edge Function secrets / Vault, with rotation and revocation.
3. For live memory, bind conversation ownership to authenticated user ID in the conversation table and enforce it before both memory read and every message write. Do not rely on a caller-supplied topic ID as authorization.
4. For voice sessions, store an owner/user ID on session creation and require it for turn insertion and session termination. A session UUID is an identifier, not an authorization token.
5. For compute, separate task creation from public status reads; task status must be scoped to the requesting user or authorized node. Internal coordinator calls must use a distinct service identity, not a public hard-coded header.
6. For file indexing, remove the source-code credential, rotate the exposed static value, validate Storage ownership using a verified user identity or signed internal job, and derive the user ID from that verified identity rather than trusting request JSON.
7. Preserve the confirmed guards on bridge receiver, identity gateway, live voice v2, dark-star memory, and avatar generation. Do not globally flip all 49 functions to JWT-on; doing so would break legitimate webhooks and internal protocols.
8. Do not deploy a fail-closed gate until caller migration and staging negative tests pass. Tests must cover missing/invalid/revoked credentials, cross-user conversation/session access, arbitrary compute task creation, task status IDOR, and file-indexer cross-user paths.

### Source fingerprints and evidence limits

- `dark-star-learning-monitor`: v32, deployed source SHA-256 `a5a4e41a79c6aa7dfaf0633018e5b3149fb45dfca12f8c8a418aa7a15ec4b473`.
- `dark-star-compute`: v32, deployed source SHA-256 `0afdfae32e7ea6f38594de83d26ea7a41a66faa9ee25d457bb54b76b20ddb351`.
- `technical-dark-star-live-memory`: v30, deployed source SHA-256 `24f4230fac2b1d4d0d78a4c77012d33f7cbc2a00794e482f7638962ac3e0dcf5`.
- `technical-dark-star-voice-session`: v54, deployed source SHA-256 `874b6b053e8c99d4bf03c5bb7a8b770f8a9dca219230bf22cd0b989bbe46d22c`.
- `aivault-file-indexer`: v34, deployed source SHA-256 `e8b57db3d1a625e1007f7d0e79ee1464a92bc5ee090b6dd5e1bb11c19e315d3d`.
- Additional deployed source reviewed: `aivault-ai-avatar-generation` v27, `aivault-bridge-receiver` v4, `aivault-identity-gateway` v31, `line-webhook-relay` v9, `technical-dark-star-live-voice-v2` v45, `dark-star-memory` v34, and `dark-star-image-generation` v50.
- The GitHub repository path for the file-indexer source was not found in the checked-in `main` tree during this pass; the deployed source is confirmed, but repository/deployment provenance is **NOT VERIFIED**.
- No live endpoint was called, no secrets were read or printed, no rows or objects were modified, and no function was deployed.

## 47. First-party frontend caller mapping and live-voice token transport mismatch — 2026-12-26

### Confirmed first-party callers

| Frontend | Deployed endpoint | Caller behavior | Finding |
|---|---|---|---|
| technical-dark-star.html | technical-dark-star-voice-session | startSession() reads the Supabase browser session and sends its Bearer access token with action=start. stopVoice() also sends a Bearer token with action=end. saveTurn() sends action=turn with only Content-Type and omits Authorization. | The frontend already has a user token available. The backend should validate it for start/end/turn and bind every operation to the authenticated user's session. The missing token on saveTurn must be fixed in the same coordinated change. |
| technical-dark-star.html | technical-dark-star-live-voice-v2 | Browser WebSocket is opened with subprotocols aivault-live-v1 and jwt-<access token>. Query parameters include voice, agent_id, model, topic_id, and optional conversation_id; no access_token query parameter is added. | The deployed handler's getToken() checks the Authorization header and URL access_token parameter, but does not parse Sec-WebSocket-Protocol. Browser WebSocket APIs do not allow arbitrary Authorization headers. Therefore the checked-in frontend token transport does not match the deployed handler token extraction. **REQUIRES TEST:** the current browser live-voice connection may be rejected as AUTH_REQUIRED. Do not weaken server authentication to work around this mismatch. |
| aivault-compute-nn-dispatch.html | aivault-compute-coordinator | Live mode directly POSTs task.create and mesh.evidence with only Content-Type; no Authorization or internal credential is attached. | **CONFIRMED unauthenticated first-party direct caller** to Coordinator v64. This page must be migrated to an authenticated user/service endpoint before Coordinator is changed to fail closed. |
| Other selected primary pages | dark-star-learning-monitor, dark-star-compute, technical-dark-star-live-memory, aivault-file-indexer | No matching endpoint references were found in technical-dark-star.html, dark-star-ebook.html, aivault-home.html, aivault-compute-nn-dispatch.html, compute-node.html, or ai-tax-jarvis-command.html. | This is only a six-page spot check, not proof that there are no callers in the full 728-code-file repository tree, private pages, workflows, or external clients. Caller inventory remains PARTIAL. |

### Required compatibility sequence

1. For voice-session, add server-side Supabase Auth validation for every mutating action. Require that the session row's owner ID equals the authenticated user before accepting turns or ending the session. Update saveTurn() to send the refreshed Bearer token. Do not treat session UUID as a credential.
2. For live-voice-v2, choose a browser-compatible token transport. Prefer a short-lived, one-time WebSocket ticket minted by an authenticated HTTPS request, then consume it during the WebSocket handshake. Avoid putting long-lived access tokens in query strings, which may leak through logs and diagnostics. Alternatively, if using Sec-WebSocket-Protocol, parse and validate it server-side, and ensure the selected subprotocol is handled correctly in the WebSocket response. Do not disable user validation.
3. For compute dispatch, route task creation and evidence reads through a backend that validates the Supabase user and applies task ownership/authorization. The current HTML page must not call the Service Role-backed Coordinator directly.
4. For learning-monitor and live-memory, continue repository-wide caller tracing before selecting the migration interface. Their current deployed handler paths remain unauthorized at application level; an unlocated caller is not a reason to leave the public route unguarded.
5. Do not make production changes until the updated frontend and backend pass staging tests for valid, missing, expired, revoked, and cross-user credentials. Verify voice session creation, turn persistence, stop/end, live WebSocket handshake, compute task creation, and evidence visibility.

### Evidence and limitations

- technical-dark-star.html on main: blob SHA 8b52686aebc0df101d60d8142d32ca64adb29cef. The inspected sections include the voice session helper, saveTurn(), token refresh, WebSocket protocol construction, and stopVoice().
- aivault-compute-nn-dispatch.html on main: blob SHA ffa7545135fee2ebb13b363d148ce0e99e2789d6. Its live-mode task.create and mesh.evidence requests contain no Authorization header.
- Deployed technical-dark-star-live-voice-v2 v45 getToken() source checks Authorization and URL access_token; no Sec-WebSocket-Protocol parsing was present in the inspected helper.
- This review did not open a live WebSocket, submit a task, invoke the voice-session endpoint, or change any frontend/backend source. Runtime connection outcome is NOT VERIFIED.

## 48. Additional deployed AI, media, voice diagnostic and avatar endpoints — 2026-12-26

### Additional findings

| Function | Deployed version / JWT | Source-confirmed behavior | Assessment |
|---|---|---|---|
| technical-dark-star-voice-diagnostic | v34 / JWT off | GET and POST both read the server-side Gemini API key, probe the model REST endpoint, mint a short-lived ephemeral token, and attempt WebSocket probes. The minted token is deleted before the response; only diagnostic status/prefix metadata is returned. No user JWT or custom secret check appears in the handler. | **P1/P2 — unauthenticated provider-credential usage and quota-abuse surface.** Actual billing impact is NOT VERIFIED. Restrict to owner/admin diagnostics or disable the public diagnostic route. |
| dark-star-reading-report | v58 / JWT off | POST supports reading/report/chat and URL retrieval paths. It forwards the incoming Authorization and apikey headers to AI Gateway but does not independently authenticate the caller or attach the Gateway internal header. | **Conditional P1 — public AI proxy if Gateway internal-secret fail-open is active.** Gateway secret presence remains NOT VERIFIED. If Gateway internal secret is configured, this caller appears not to satisfy it unless the request carries the exact internal credential. Preserve Gateway fail-closed behavior and add caller authorization. |
| aivault-causality | v27 / JWT off | Uses Service Role for story/worldline/session/chapter/event data. Session operations such as advance/intervene validate a hashed session token. However create_story, import_ebook, extract, start_session and inspect are routed without user JWT validation; inspect reads story/chapter/worldline data by story ID. extract calls AI Gateway without an internal header. | **P2 — mixed public/private authorization boundary.** May be intentional for a public game, but story visibility, creation quotas, extract permissions and Gateway authorization must be explicitly defined. |
| aivault-video-generate | v35 / JWT off | POST returns ZERO_SPEND_POLICY_BLOCKED before the Rewind generation call. GET without job ID returns status/config metadata; GET with a caller-supplied job ID queries Rewind and returns job status/video URL. No owner/session check appears in the handler. | **Generation path currently blocked.** P2 read-side IDOR/privacy risk if job IDs are not treated as private. Preserve the POST zero-spend block. |
| aivault-ai-avatar-serve | v25 / JWT off | GET accepts an agent ID, reads avatar metadata with Service Role, and signs an object URL from the private aivault-files bucket for one hour. No user ownership check appears in the handler. | **Conditional P1/P2 — private signed-URL disclosure path.** Current read-only DB check found 1,010 avatar rows but zero rows with avatar_path set; the signed-file path is presently dormant for those rows. |
| aivault-ai-image-generation | v27 / JWT off | POST returns ZERO_SPEND_POLICY_BLOCKED unconditionally before the internal-secret check and before provider execution. | **Currently blocked by zero-spend policy.** Keep the early return; do not remove it during unrelated auth work. |
| technical-dark-star-voice-sdk-relay | v43 / JWT off | Parses a jwt- prefixed Sec-WebSocket-Protocol value, validates the token with Supabase Auth getUser, and rejects missing/invalid tokens before upgrading the socket. | **Custom user-auth guard confirmed.** This is a useful reference for browser WebSocket JWT transport, but it is not a drop-in replacement for live-voice-v2 because its memory and compute behavior differ. |
| legal-research | v31 / JWT off | Public POST retrieves official/legal public web sources; no Service Role client, database write or provider API key appears in the inspected handler. | **Lower-risk public retrieval endpoint** based on current source. Add rate limiting/size bounds if public traffic becomes material. |

### Read-only data verification for avatar storage

A read-only SQL check of the first-base project found:
- Storage buckets aivault-files, ebook-owner and ebook-private are all configured private.
- public.aivault_ai_avatars contains 1,010 rows.
- Zero rows currently have avatar_path populated.

This does not prove that no other table or object contains private avatar assets. It does mean the currently inspected avatar-serving endpoint has no populated avatar_path values to sign from this table at the time of the query.

### Remediation implications

1. Require an owner/admin credential for technical-dark-star-voice-diagnostic. The endpoint performs provider operations even when invoked with GET; do not leave diagnostics as an unrestricted public probe.
2. Add an explicit user/service authorization contract to dark-star-reading-report and aivault-causality. Do not rely on a downstream optional Gateway secret as the only control for public entry points.
3. For aivault-causality, decide which actions are intentionally public. If public story creation/import is intended, add rate/size quotas and keep inspect scoped to public stories or a valid session token. Require session ownership for private story extraction and inspection.
4. Keep aivault-video-generate POST blocked until the provider is confirmed zero-cost and the user explicitly approves any change. Scope GET job status to the job owner or a short-lived job access token.
5. Add an authenticated owner/user check before aivault-ai-avatar-serve signs any private object. If avatars are intentionally public, use a public-safe bucket/object policy rather than exposing a Service Role signing endpoint.
6. Preserve technical-dark-star-voice-sdk-relay's verified subprotocol parser as a reference, but first reconcile the browser caller and deployed live-voice-v2 implementation; do not swap endpoints without memory/compute regression tests.

### Evidence and limits

- technical-dark-star-voice-diagnostic v34 source SHA-256 5dec27a7fca4b183e144a8fffe43a33634d045a06f1e05570314cce88186bf10.
- dark-star-reading-report v58 source SHA-256 9c1f0af5f58470e2458ff8ac1ab234739ee130245e0832f0ead52295b38390f6.
- aivault-causality v27 source SHA-256 53773a2e3d8e0eef5b2bd034a873f8ba02ef60c1c2b1669efabddb5f523dbc92.
- aivault-video-generate v35 source SHA-256 dc2c5dbc5d7813717e983effffad51fd563fa3932c952e0ea26904abb1e2378a.
- aivault-ai-avatar-serve v25 source SHA-256 1f47ded28d54cab9ea30899f8ba876e0b38af9abca0c439e923ce62a3d4bae78.
- aivault-ai-image-generation v27 source SHA-256 5ee3688a91a1b3d554a84a2587a8abd8e077bbbd79f0e5723946f1cafd4d2f15.
- technical-dark-star-voice-sdk-relay v43 source SHA-256 3f63f5e1ec19853ee048ea43700a9c5f2da0591ab10d97c658eff0802cc8cb46.
- legal-research v31 source SHA-256 c442c7dcaf0e0aad62ae19dd9703bb309dc4393c3d0547cbe36c2ffb7cc0e5a1.
- SQL verification was read-only. No storage object was downloaded, no provider request was sent, and no endpoint was invoked.

## 49. Remaining public wrappers, diagnostics and zero-spend guards — 2026-12-26

### Additional high-priority and conditional findings

| Function | Deployed version / JWT | Source-confirmed behavior | Assessment |
|---|---|---|---|
| course-creator | v36 / JWT off | Public POST checks only that COURSE_CREATOR_AI_SECRET exists in the server environment; it does not compare any incoming header/token. It then calls course-creator-ai and attaches the internal secret itself. The downstream course-creator-ai correctly rejects requests without the exact internal secret, but this wrapper supplies it for every caller. | **P1 latent trust-boundary defect; current provider path is blocked.** The wrapper can reach the trusted downstream service without authenticating the caller, but deployed course-creator-ai v35 returns ZERO_SPEND_POLICY_BLOCKED before its auth gate/provider code. Current Gemini/Groq execution through this route is therefore blocked; do not describe this as active public inference. The gap becomes exploitable if the downstream early return is removed without first fixing the wrapper. |
| technical-dark-star-voice-sdk-diagnostic | v32 / JWT off | GET and POST both construct the Gemini SDK, connect to the Live model, wait briefly, close the session, and return diagnostic event metadata. No user JWT or custom secret check appears in the handler. | **P1/P2 — unauthenticated provider-probe surface.** Preserve the separate owner-only diagnostic requirement; actual billing/quota impact is NOT VERIFIED. |
| aivault-mainland-gateway | v32 / JWT off | Public POST can route ordinary requests to AI Gateway, forwarding incoming headers; it also performs public Baidu search for matching search intents. It does not independently authenticate the caller. | **Conditional P1 — another public AI Gateway wrapper.** If Gateway internal-secret fail-open is active, this can relay public model requests. If the Gateway secret is configured, the request must carry a valid internal credential; runtime secret presence remains NOT VERIFIED. |
| technical-dark-star-voice-clone-test | v34 / JWT off | The source contains ElevenLabs clone, speak and delete helper functions, but the POST handler returns ZERO_SPEND_POLICY_BLOCKED unconditionally before dispatching any helper. GET reports public-test status only. | **Currently blocked.** Keep the unconditional zero-spend block; do not infer that the helper code is reachable. |
| technical-dark-star-vision-test | v41 / JWT off | WebSocket requests are rejected with ZERO_SPEND_POLICY_BLOCKED before Gemini Live connection. Non-WebSocket requests return diagnostic metadata only. | **Currently blocked for live inference.** Preserve the early block until zero-cost operation is proven. |
| fish-tts | v33 / JWT off | POST returns ZERO_SPEND_POLICY_BLOCKED before any TTS provider call. | **Currently blocked.** Preserve the early block. |
| dark-star-sandbox | v36 / JWT off | POST accepts HTML and performs static structural checks; response explicitly reports ai_gateway_touched=false. No arbitrary browser execution, Service Role client or provider call appears in the inspected handler. | **Low-risk public static validator** on current source. Keep execution disabled. |
| dark-star-draw-sandbox | v34 / JWT off | POST performs static SVG validation and reports browser_runtime_executed=false; code blocks script elements and does not execute the supplied SVG. | **Low-risk public static validator** on current source. Keep execution disabled. |
| aivault-collaboration-directory | v35 / JWT off | GET-only public directory response; no Service Role or write operation appears in the inspected source. | **Expected public read endpoint**, subject to reviewing the exact fields returned for privacy. |
| aivault-weather | v5 / JWT off | GET-only weather response reads the CWA key server-side. /config returns the configured map tile key only when the Origin matches the first-base Pages origin. | **Public weather endpoint with origin-filtered config.** Origin/CORS filtering is not a substitute for a restricted Google Maps browser key; confirm provider-side key restrictions. The source comment calling this example-only is inconsistent with the deployed active v5 function record. |

### Course Creator wrapper control

The course-creator-ai v35 downstream function has a proper fail-closed check: it rejects requests if COURSE_CREATOR_AI_SECRET is missing and requires an exact x-course-creator-internal or Bearer-secret match. The v36 course-creator wrapper undermines that boundary by injecting the secret into every downstream request after checking only that the secret exists. The wrapper must itself authenticate an authorized user or internal service before calling the downstream function. Do not weaken the downstream guard.

### Remediation implications

1. Add a real incoming auth check to course-creator before it injects the downstream internal secret. Preserve the downstream ZERO_SPEND_POLICY_BLOCKED early return. Current deployed course-creator-ai v35 blocks provider execution before its internal-auth gate; therefore this is a latent trust-boundary defect, not a confirmed active public provider-spend path. Prefer Supabase user validation plus product authorization/quota checks for user-facing course generation, or a dedicated internal service identity for machine-to-machine calls.
2. Restrict technical-dark-star-voice-sdk-diagnostic and technical-dark-star-voice-diagnostic to owner/admin access. Both perform real provider probes, not local-only health checks.
3. Keep all currently blocked zero-spend POST/WebSocket routes blocked: technical-dark-star-voice-clone-test, technical-dark-star-vision-test, fish-tts, aivault-ai-image-generation and aivault-video-generate. The presence of dormant provider helper code is not permission to enable it.
4. Add an authenticated or rate-limited policy to aivault-mainland-gateway and verify the Gateway internal secret is configured and fail-closed before treating this wrapper as safe.
5. Keep dark-star-sandbox and dark-star-draw-sandbox limited to static analysis. Do not add eval, browser execution, or provider calls to these public endpoints without a new threat review.
6. Review public directory fields and the intended public status of weather data separately from authentication findings.

### Evidence and limits

- course-creator v36 source SHA-256 672fe9bfe9921c7db26c4430daa1c63a231ba5d4910891a2b26ca6691677d183.
- course-creator-ai v35 source SHA-256 13e990a68f33ae05e1457ae7be36ab0d583508b3ac0d6c0ced3fecb16fc1b0ac.
- technical-dark-star-voice-sdk-diagnostic v32 source SHA-256 42794d016e1a90a33d16f492b579c01a052ca1eda3224b65fc51b212a13e9bd4.
- aivault-mainland-gateway v32 source SHA-256 f8980cc49d9dd6c98b354940b2c68308a42e1a0034e04439ac87b95a12776f01.
- technical-dark-star-voice-clone-test v34 source SHA-256 2728a3136d2151083393a986385e2ca5b9d4caf831c27444142b0a8fb1e52b34.
- technical-dark-star-vision-test v41 source SHA-256 b09c2dd02bea515af7508486fc3314f21ee8bb24dd90be53d08026409ac8a10d.
- fish-tts v33 source SHA-256 826dcc933b2d0597d66142b7f199222f81e9b196daec99ab81c662742ae35768.
- dark-star-sandbox v36 source SHA-256 51d760352ac8b1c07e6a095298fcae1591eb2301041be59944ca698fccedb6d0.
- dark-star-draw-sandbox v34 source SHA-256 875e4903b8ff4151c08ccb416d91945574db6d378da66e041843db3b5b8a5d2b.
- aivault-collaboration-directory v35 source SHA-256 86be69d93530f7ca2d633ecf92656cd3e7f7805e2d3b9dab25dbb5887496a092.
- aivault-weather v5 source SHA-256 b2562103a9d4a8feb27e54d1f718edbb022796462f3732ce0c27c85841b4a0c5.
- No provider request, function invocation, deployment or secret read occurred during this source review.

## 50. Full deployed Edge Function to Edge Function caller scan — 2026-12-26

A literal target-string scan was run across all 109 deployed Edge Function source bundles, not only the 49 functions with verify_jwt=false. The target set included the higher-risk endpoints from sections 46–49: dark-star-learning-monitor, dark-star-compute, technical-dark-star-live-memory, technical-dark-star-voice-session, aivault-file-indexer, course-creator, technical-dark-star-voice-diagnostic, technical-dark-star-voice-sdk-diagnostic, aivault-mainland-gateway, dark-star-reading-report, aivault-ai-avatar-serve, aivault-causality, and aivault-video-generate.

### Results

- No other deployed Edge Function source bundle contained a literal direct endpoint reference to dark-star-learning-monitor, dark-star-compute, technical-dark-star-live-memory, technical-dark-star-voice-session, aivault-file-indexer, technical-dark-star-voice-diagnostic, technical-dark-star-voice-sdk-diagnostic, aivault-mainland-gateway, dark-star-reading-report, aivault-ai-avatar-serve, aivault-causality, or aivault-video-generate.
- course-creator-ai v35 contains documentation naming course-creator as its intended caller and implements the internal-secret gate. This is the expected relationship; the course-creator v36 wrapper calls it and injects the secret after only checking that the secret exists.
- technical-dark-star v72 contains the string dark-star-compute as a task type/default value in its task payload. The inspected code dispatches through aivault-ai-bridge /compute/request; it does not call the dark-star-compute Edge Function URL. This is a string match, not a direct function caller.
- No deployed function caller for technical-dark-star-live-memory was found by literal source scan. This does not make its current Service Role-backed WebSocket route safe; it remains a reachable public handler unless another external gateway control exists.

### Caller map confirmed outside the deployed Edge Function bundles

- technical-dark-star.html calls technical-dark-star-voice-session over HTTPS and technical-dark-star-live-voice-v2 over WebSocket.
- aivault-compute-nn-dispatch.html directly calls aivault-compute-coordinator for task.create and mesh.evidence without an auth header.
- course-creator v36 calls course-creator-ai v35 and supplies the downstream internal secret itself.
- Other direct first-party pages and private-page HTML were not exhaustively scanned in this pass.

### Confidence and limitations

This scan is a source-literal direct-caller inventory. It does not find dynamically assembled URLs, indirect generic HTTP clients, private-page content not present in the GitHub tree, GitHub Actions scripts not fetched in this turn, external compute nodes, or third-party clients. A no-match result is not proof that an endpoint has no callers. Caller inventory remains PARTIAL for all targets except the specific direct relationships listed above.

No Edge Function was invoked or deployed. No database rows, Vault secrets, provider credentials, or private files were read by this caller scan.

## 51. Course Creator downstream zero-spend guard correction — 2026-12-26

A deeper inspection of the full deployed `course-creator-ai v35` handler found an unconditional return:

`ZERO_SPEND_POLICY_BLOCKED`, HTTP 403, `provider_called:false`.

This return occurs after method handling but before the environment gate, internal authentication gate, request parsing, and Gemini/Groq provider execution. Consequently:

- **CONFIRMED:** `course-creator v36` does not authenticate its inbound caller before injecting `COURSE_CREATOR_AI_SECRET` into the downstream request.
- **CONFIRMED:** `course-creator-ai v35` has a fail-closed internal-auth helper in source.
- **CONFIRMED:** the currently deployed handler exits before reaching that helper or provider code.
- **CONFIRMED:** the current deployed flow therefore blocks Gemini/Groq execution regardless of the upstream wrapper's secret injection.
- **NOT VERIFIED:** provider billing impact in any other path.
- **REQUIRES TEST:** no live request was sent to prove runtime response; this conclusion is based on deployed handler control flow.

Corrected risk classification: latent P1 trust-boundary defect, not a currently confirmed public provider-inference path. Keep the downstream zero-spend guard in place. Fix and test the upstream caller-authentication boundary before any future change that could make provider execution reachable.

A separate staging contract was created at `docs/COURSE_CREATOR_AUTH_REMEDIATION_TEST_PLAN.md` on branch `security/course-creator-auth-contract-20261226`. It specifies separate user and service identities, caller-inventory gates, minimal health output, CORS, request bounds, quota checks, and negative/positive staging cases. This new branch is based on main and contains documentation only.

## 52. Private-page caller inventory — Compute Mesh and avatar serving — 2026-12-26

A read-only SQL scan examined the stored HTML in `public.aivault_private_pages` for literal references to the high-risk endpoints listed in sections 46–50. The query returned only matching page slugs, endpoint names, and source lengths; targeted excerpts were then inspected for the two matching pages. No page content was changed.

### Confirmed private-page callers

| Private page slug | Endpoint | Confirmed behavior | Assessment |
|---|---|---|---|
| `compute-mesh` | `aivault-compute-coordinator` v64 | Stored HTML directly POSTs to the Coordinator. Its helper sends only `Content-Type: application/json`; no Authorization, apikey, or dedicated internal credential is attached. It sends `node.heartbeat`, `task.request`, `task.progress`, `task.result`, `pipeline.status`, `pipeline.start`, and `enterprise.status`. | **CONFIRMED first-party browser caller without an auth header.** The direct node/task calls match the Coordinator's Service Role-backed operations. The pipeline endpoints are additional actions reachable from this page; their exact downstream side effects should be tested before remediation. |
| `agent-collaboration` | `aivault-ai-avatar-serve` v25 | Stored HTML fetches the avatar-serving endpoint with `?agent_id=<id>` and no Authorization header. The ID is sourced from message sender metadata. | **CONFIRMED first-party anonymous avatar lookup.** Existing review found the function can sign private Storage object URLs without user ownership validation; current populated avatar_path count was zero in the prior read-only check. This is a latent privacy boundary until actual paths are populated, not evidence of a currently exposed avatar object. |

### Private-page search results

- The stored HTML scan found no literal references in the returned private-page rows to dark-star-compute, dark-star-learning-monitor, technical-dark-star-live-memory, technical-dark-star-voice-session, aivault-file-indexer, course-creator, either voice diagnostic endpoint, aivault-mainland-gateway, dark-star-reading-report, aivault-causality, or aivault-video-generate.
- This is a literal-string search of the currently stored `aivault_private_pages` HTML rows, not a proof that those functions have no callers. URLs may be dynamically assembled, pages may be hosted elsewhere, or external clients may call them.
- The table's private HTML was not copied to GitHub or made public. Only the endpoint excerpts needed to confirm the two relationships were inspected.

### Required remediation order

1. Treat `compute-mesh` as a live first-party caller in the Coordinator migration plan. Do not add a blanket JWT gate to the Coordinator until this page has a supported authenticated node/service identity.
2. Replace browser-originated node operations with a server-mediated, node-bound credential flow. A browser-generated node ID or a page secret is not sufficient proof of node identity.
3. Preserve the existing Bridge path for agent-originated compute work; do not bypass it or remove current node/task operations.
4. For `agent-collaboration`, decide whether avatars are intentionally public. If not, authenticate and verify the requested agent/avatar ownership before signing a URL. If avatars are public by product design, use a public bucket/object policy rather than signing arbitrary private paths.
5. Test `pipeline.start`, `pipeline.status`, and `enterprise.status` as separate operation classes; do not assume the UI's display labels fully describe backend effects.

### Evidence limits

- The SQL inspection was read-only. No private HTML rows were updated, exported to the repository, or published.
- The direct endpoint references and request headers are source-confirmed from stored HTML.
- Actual internet reachability and current runtime exploitation were not tested.
- No function, database policy, secret, workflow, or production deployment was changed.

## 53. Compute Mesh pipeline action semantics — 2026-12-26

The private-page caller review was followed by a source inspection of Coordinator v64 and its imported tensor-pipeline implementation. This changes the operation classification for two browser actions.

### pipeline.start

- Calls `tensorPipelineStart(db)`.
- Reads recent node metadata and filters eligible tensor-capable nodes.
- Requires at least two eligible nodes.
- Creates/upserts a fixed, small tensor-validation task using a deterministic five-minute time-window task ID.
- The source comment explicitly limits this to a fixed proof workload: no arbitrary model, code, or user-supplied payload.
- It is idempotent within the five-minute window, but it is still a write-capable task enqueue operation.
- It reports that the purpose is fixed-kernel validation, not video generation; enterprise access remains closed and billing disabled in the response.

Classification: **bounded but mutating task enqueue**. It must require an authenticated/authorized caller or an approved internal control plane. Do not classify it as a harmless status endpoint.

### pipeline.status

- Calls `tensorPipelineStatus(db, pipeline_id)`.
- Validates the pipeline ID format and reads task/assignment rows.
- Calls `recoverTensorLeases(db, tasks)`, which can update expired leases/task state.
- If the first stage is verified and stage two does not yet exist, it calls `enqueueTensorNext(...)`, which creates/upserts the next-stage task.
- It then reports pipeline progress and verification.

Classification: **read + state-recovery + conditional task enqueue**. Despite the action name, this is not read-only. An unauthenticated caller can reach state-changing logic if the route is reachable.

### enterprise.status

- Returns static closed-access / unset-pricing / billing-disabled metadata.
- No write or provider call appears in the inspected branch.

Classification: **read-only status response**, although the endpoint still inherits the Coordinator's missing caller-authentication boundary.

### Updated remediation requirement

- Authenticate and authorize all three pipeline operations at the Coordinator boundary.
- Treat `pipeline.start` as a bounded enqueue permission.
- Treat `pipeline.status` as a state-changing orchestration permission, not merely a read permission.
- Consider splitting status inspection from lease recovery/next-stage advancement so read-only clients cannot trigger orchestration.
- Keep the fixed-kernel validation restrictions, two-node requirement, deterministic idempotency window, and explicit no-video/no-enterprise/billing-closed state.
- Add staging tests for repeated starts, unauthorized status polling, lease recovery, duplicate stage enqueue, and cross-pipeline ID substitution.

No pipeline was started, no task was enqueued, no lease was recovered, and no database rows were changed during this source inspection.

## 54. Compute node identity lifecycle — proposed contract, not deployed — 2026-12-26

This section defines the target identity model from the deployed Coordinator v64 and Bridge v37 source inspection. It is a design contract only. No credential table, migration, secret, endpoint, or deployed function was changed.

### 54.1 Existing state and incompatibilities

**Coordinator v64**
- Creates a Service Role Supabase client at module scope.
- Its request dispatcher does not validate an incoming user JWT or a node-specific credential before dispatching operations.
- `node.register` accepts a caller-supplied node ID and caller-supplied capability metadata, then upserts it.
- `node.heartbeat` updates the row selected by caller-supplied node ID; it does not prove possession of a credential bound to that node.
- `task.request`, `task.progress`, and `task.result` accept caller-supplied node/task/assignment identifiers. Tensor lease-generation checks are integrity checks for that workload, not a substitute for authenticating the node.
- `pipeline.start` and `pipeline.status` are write-capable orchestration actions (see section 53).

**Bridge v37**
- Has an agent-token hash lookup against `aivault_ai_agents.auth_token_hash` and a separate fail-closed internal-secret check for agent/internal calls.
- Its Coordinator helper sends a dedicated internal header only when a configured internal secret exists. The deployed Coordinator currently does not validate that header.
- Bridge-mediated agent compute should remain the supported agent path; browser pages must not receive the Bridge's internal secret or a service-role credential.

**Current node schema**
- `compute_mesh_nodes` stores node identity and capability/heartbeat metadata but has no credential hash, credential version, enrollment state, revocation timestamp, or explicit node owner.
- The current `compute_mesh_assignments` table records task/node assignment state but does not authenticate the caller that submits progress/results.
- Therefore the existing node ID is a label, not an authenticated principal.

### 54.2 Three principal classes

| Principal | Authentication proof | Allowed scope | Must not receive |
|---|---|---|---|
| Human user | Supabase Auth access token validated server-side with Auth `getUser()`; authorization derived from trusted server-side records | Read authorized user-facing status; request only explicitly permitted tasks | Node credential, Bridge internal secret, service-role key |
| Compute node | Random high-entropy per-node credential, stored only as a hash server-side; exact node binding and active credential version checked on every node operation | Own heartbeat, capability update, task lease, own assignment progress/result | Other node credentials, user session, service-role key, coordinator internal secret |
| Internal service/agent | Distinct service-to-service secret or signed workload identity; Bridge agent tokens remain separately validated | Only explicitly allowlisted service operations and agent-authorized task creation | Browser-distributed secrets, generic shared user/node credential |

A principal from one class must never be silently accepted as another class. In particular, a Supabase user JWT is not a node credential, a Bridge agent token is not a Coordinator internal secret, and a service-role key is not an application-level internal secret.

### 54.3 Enrollment lifecycle

1. **Untrusted discovery:** a new browser/worker may submit capability evidence to a staging intake endpoint. It cannot create an active trusted node or claim tasks.
2. **Approval:** a trusted owner/admin workflow approves the specific node record and its permitted capability class. Approval must not be inferred from a caller-supplied `status=READY`, node ID, browser user-agent, GPU claim, or client metadata.
3. **Credential issuance:** the server generates a cryptographically random node credential once, returns it only to the approved node over TLS, and stores only a one-way hash plus credential version and lifecycle metadata. Do not log the raw credential.
4. **Binding:** every node operation derives the node identity from the credential record. A request-supplied `nodeId` is only a consistency check; mismatch is rejected. Never let the request choose another node's identity.
5. **Heartbeat and leasing:** heartbeat, task request, progress, and result all require the same active node principal. A node may update only its own row and assignments leased to that node, with task/assignment/lease-generation checks.
6. **Rotation:** issue a new credential version, activate it, then revoke the old version. Do not print either credential in logs or PRs. Support a bounded overlap only if explicitly needed and tested.
7. **Revocation:** disable the credential server-side immediately; reject subsequent requests even if the node row still says READY. Mark the node unavailable and expire/release its leases through a controlled recovery path.
8. **Deletion/retirement:** preserve audit metadata; do not cascade-delete task history or assignments as part of ordinary credential revocation.

### 54.4 Proposed storage boundary (not yet migrated)

A separate private table is preferred over placing raw tokens or reusable secrets on `compute_mesh_nodes`. Candidate logical fields:

- `id` (UUID primary key)
- `node_id` (FK/unique binding to the canonical node)
- `credential_hash` (unique, non-null; never raw token)
- `credential_version` (monotonic integer)
- `status` (`PENDING`, `ACTIVE`, `REVOKED`)
- `scopes` (narrow allowlist; not arbitrary client-supplied permissions)
- `created_at`, `activated_at`, `rotated_at`, `revoked_at`, `last_used_at`
- `approved_by` (trusted owner/admin identity, where available)

Required database posture:
- Place credentials in a non-exposed schema if the project supports the intended server-side access pattern; otherwise keep the table in `public` with RLS enabled and no `anon`/authenticated grants or policies.
- Access only through a narrowly scoped server-side function using the existing Service Role client; never expose credential hashes through PostgREST or status/evidence responses.
- Do not add broad `SECURITY DEFINER` functions or permissive RLS policies to make this work.
- Add uniqueness and foreign-key constraints only after validating legacy duplicate node IDs and the actual node lifecycle.
- Keep a reversible migration and a separately reviewed rollback; do not drop or rewrite existing node/task/assignment rows.

This is a candidate schema, not SQL ready for production. The exact schema and grants require a migration review and staging proof.

### 54.5 Operation-to-principal policy

| Operation | Required principal | Additional authorization |
|---|---|---|
| `node.register` | Approved enrollment service / owner approval flow | New ID generated or reserved server-side; never trust caller-selected active status |
| `node.heartbeat`, `node.capability` | Matching active node credential | Credential node_id must equal target node_id |
| `task.request` | Matching active node credential | Node eligible, task compatible, lease atomically claimed |
| `task.progress`, `task.result`, `task.failure` | Matching active node credential | Assignment belongs to node; lease generation and task state validated |
| `task.create` | Authorized user or internal agent/service | User quota/ownership or agent permission checked independently |
| `mesh.pool`, `mesh.status`, `mesh.evidence` | Authenticated user/service | Filter fields and rows by role; evidence must not disclose private task payloads or other tenants |
| `pipeline.start` | Internal orchestration service or explicit operator permission | Fixed validation task only; idempotency and two-node gate retained |
| `pipeline.status` | Read-only user may inspect a read-only projection; orchestration worker alone may recover/advance | Split status query from lease recovery and next-stage enqueue |
| `enterprise.status` | Authenticated user or intentionally public minimal endpoint | Static status only; no internal topology disclosure |

### 54.6 Migration sequence and compatibility gates

**Stage A — inventory and shadow verification**
- Enumerate every caller, including private pages, external nodes, GitHub workflows, and direct browser clients.
- Add a non-mutating staging verifier; do not enforce in production.
- Record caller class and operation type without logging credentials.
- Confirm all currently supported nodes can receive and persist their own credential securely.

**Stage B — enrollment and node credential service**
- Implement approval, issue, hash, verify, rotate, and revoke in staging.
- Test missing, malformed, unknown, revoked, rotated, wrong-node, replayed, and expired credentials.
- Confirm the raw credential is returned once only and is absent from logs, errors, database rows, and status responses.

**Stage C — dual-run with explicit caller migration**
- Migrate `compute-mesh` browser UI to a server-mediated flow; do not put a node secret in HTML/localStorage as a substitute.
- Migrate any actual worker runtime to node credentials stored in its protected local secret store.
- Preserve Bridge's agent-token validation and establish a separately configured Coordinator service identity. Never rely on a missing-secret fallback.
- Keep old operations available only in an explicitly bounded staging/compatibility mode; no indefinite unauthenticated fallback in production.

**Stage D — enforcement**
- Enforce principal-class and operation scopes at the Coordinator boundary.
- Split read-only pipeline status from orchestration side effects.
- Reject all unauthenticated direct browser requests and all node ID/credential mismatches.
- Verify Bridge, node workers, private UI, and all workflows before rollout.

**Stage E — cleanup**
- Remove legacy unauthenticated paths only after logs and tests prove no supported caller uses them.
- Revoke temporary credentials and compatibility grants.
- Run Supabase Security Advisors and regression tests; preserve the existing RLS posture and all agent roles/functions.

### 54.7 Explicit non-actions and unresolved decisions

- No production credential table or migration was created.
- No node credential was generated, stored, or rotated.
- No Coordinator/Bridge function was deployed or modified.
- No RLS policy, role, or existing node/task row was changed.
- No compute task or pipeline was started.
- Owner approval authority and a safe node-side secret store have not yet been verified. These are blockers for production enrollment.
- A browser-only node using page JavaScript cannot safely hold a durable machine credential against the page's own execution context. Such clients need a server-mediated session/short-lived scoped token design or must remain untrusted/limited.

## 55. Live node inventory and capability-classifier defect — 2026-12-26

A read-only query joined all current `compute_mesh_nodes` rows to `compute_mesh_assignments` and `compute_mesh_tasks`. No node/task/assignment rows were changed.

### 55.1 Inventory snapshot

- Registered node rows: **11**.
- GPU/browser nodes: **10** (8 advertise WebGPU; 2 advertise WebGL2).
- CPU worker rows: **1**, Linux x86_64, CPU-only, capability metadata says 8 CPU cores.
- All 11 database rows currently say `status=READY` and `available=true`.
- Newest `last_seen`: **2026-11-22 23:16:13 UTC**.
- The remaining nodes' last_seen timestamps range from 2026-10-27 back to 2026-10-11.
- Therefore **0 nodes have a heartbeat within the last 2 minutes** as of this audit. READY/available are stale stored values, not proof of current liveness.
- Every row has `memory_gb=NULL`; accelerator metadata is empty for all listed browser nodes. Hardware VRAM/system RAM is not established.

Browser platform evidence from user-agent metadata:
- 7 rows identify iPhone/iOS.
- 1 row identifies an Android tablet/WebView.
- 1 row identifies a Linux/Xiaomi browser.
- 1 row has no platform string.
These are browser clients, not evidence of dedicated persistent GPU servers.

### 55.2 Workload evidence

Assignment join returned **46 assignment rows**:
- 45 have status COMPLETED.
- 1 remains ASSIGNED (on `GPU-NODE-FC68AFF7`, last updated 2026-10-16).
- The completed work is overwhelmingly `gpu-u32-mix`, with a small number of `webgpu-compute` and `cpu-u32-mix` tasks.
- Two assignment rows have no matching `compute_mesh_tasks` row. This is an orphan-history/data-integrity issue to investigate; do not delete or rewrite these records during auth migration.
- These results demonstrate historical arithmetic workload completion only. They do not establish LLM inference, model loading, distributed model parallelism, audio/video generation, sustained throughput, or production availability.

### 55.3 Confirmed capability-classifier feedback defect

The deployed SQL function `public.darkstar_normalize_compute_capability(text,jsonb,jsonb,jsonb,numeric)` builds its search string from the entire `p_capability::text`, including nested `aivault_compute_capability` output from earlier runs. It then classifies any string containing `apple` as `apple_silicon`.

Observed consequence:
- An Android/Xiaomi browser row currently contains nested `platform_family: apple_silicon`.
- Its original user-agent is Android/Xiaomi, not Apple hardware.
- The classifier can feed its own previous output back into its next decision, making an incorrect label sticky.

This is a **CONFIRMED source-level classification defect**. The function also infers accelerator classes from broad string matches, so capability claims should be treated as unverified until a corrected classifier is tested against a fixed device fixture set.

### 55.4 Required correction and test plan

1. Classify from authoritative raw platform/device fields only; explicitly exclude prior `aivault_compute_capability` output from the input string.
2. Use ordered, mutually exclusive platform detection: iOS/iPhone, Android, macOS, Linux, Windows, unknown. Do not infer Apple Silicon from the generic token `apple` in a nested label.
3. Separate device family from accelerator availability. A browser advertising WebGPU is not proof of a dedicated GPU, available VRAM, or a usable model runtime.
4. Record provenance and confidence for every capability field: observed by runtime test, reported by client, inferred, or unknown.
5. Test fixtures for iPhone/iOS, macOS Apple Silicon, Linux/Xiaomi, Android WebView, Windows/NVIDIA, AMD/ROCm, and unknown user-agent; include poisoned prior output to prove no self-reinforcement.
6. Treat all current nodes as **STALE / REQUIRES REVALIDATION** for scheduling until fresh heartbeat and active challenge-response proof succeed.
7. Keep the old READY/available rows intact for audit history. Enforce freshness in the scheduler/read projection first; do not bulk mutate or delete nodes as a shortcut.
8. Investigate the one stale ASSIGNED row and two orphan assignment rows with read-only evidence before any cleanup.

### 55.5 Readiness classification

- **CONFIRMED:** 11 stored node records; 10 browser GPU claims and 1 CPU worker record; all stale by heartbeat; historical arithmetic assignments exist.
- **NOT VERIFIED:** actual physical hardware identity, current device availability, persistent runtime, usable memory, VRAM, sustained throughput, model inference ability, secure local credential storage.
- **BLOCKED:** promoting any of these records into a trusted production compute pool until re-enrollment, node-bound credentials, current liveness, and workload-specific benchmarks are completed.

No migration or SQL function change was made. No node status, availability flag, assignment, task, credential, or secret was changed.

## 56. Stale-node admission and ranking behavior — 2026-12-26

Read-only source inspection of deployed Coordinator v64 and a read-only execution of the SQL ranking function confirmed two additional operational defects.

### 56.1 Ranking function does not exclude stale nodes

The deployed SQL function `public.darkstar_rank_compute_nodes(jsonb)` filters only:
- `available = true`
- status in `READY`, `AVAILABLE`, `IDLE`, `ONLINE`

It adds 10 score points when `last_seen` is within two minutes, but does **not** require that condition for eligibility. Consequently, a stale node can still be returned with a nonzero score.

A read-only invocation for an LLM task profile with minimum memory 1 GB returned all 11 existing stale nodes. Every node had `memory_gb=NULL`; results showed `memory_ok=false`, yet rows remained in the ranking output. This proves the ranking function's output must not be treated as a trusted eligible-node list.

No evidence yet establishes that a production Edge Function currently calls this SQL ranking function; runtime caller linkage remains NOT VERIFIED.

### 56.2 Coordinator task.request does not enforce heartbeat freshness

Deployed `aivault-compute-coordinator v64` source inspection:
- `requestTask` loads a node by caller-supplied `nodeId`.
- It rejects missing nodes and checks selected status/GPU conditions.
- It does not check `last_seen` against a freshness TTL before selecting and claiming work.
- A stored `READY`/available node with an old heartbeat is therefore not excluded by this handler's visible admission checks.

This is a CONFIRMED code-path omission. Actual public reachability and successful task claim by an unauthenticated external caller remain subject to the separately documented authentication/reachability verification; no live POST or task claim was attempted.

### 56.3 Required scheduling safety gates

1. Define one canonical liveness predicate with a bounded TTL and clock-skew allowance. For browser nodes, default admission TTL should be conservative and configurable; do not treat historical READY as liveness.
2. Apply the predicate at **every work-admission point**, especially `task.request`, ranking/selection, lease renewal, and task assignment.
3. Enforce task-profile requirements as hard eligibility gates (e.g. required memory must not be satisfied by NULL); scoring must only rank nodes already proven eligible.
4. Reject future-dated or malformed heartbeat timestamps.
5. Separate node liveness from node authorization: fresh heartbeat alone is not proof of node identity. Require both authenticated node identity and current liveness.
6. Add tests: stale READY, null heartbeat, future heartbeat, exactly-at-TTL, just-over-TTL, paused/offline, valid fresh node, and NULL/insufficient memory.
7. Preserve existing historical rows and assignments; implement read-side exclusion first, then staged code rollout after caller migration.

Status:
- **CONFIRMED:** ranking SQL includes stale rows; current deployed Coordinator `requestTask` has no visible heartbeat freshness gate.
- **NOT VERIFIED:** whether the SQL rank function is invoked by any deployed production caller; whether an external caller has successfully claimed work through the public route.
- **REQUIRES TEST:** shared liveness predicate and workload hard-gate tests.
- **BLOCKED:** production scheduling with existing stale rows until identity authentication and freshness gates are implemented and verified.

No SQL function, Edge Function, task, assignment, node, secret, RLS policy, or deployment was changed.
