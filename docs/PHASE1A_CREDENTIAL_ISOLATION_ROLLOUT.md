# AIVAULT Phase 1A — Credential Isolation Rollout Plan

Status: DESIGN ONLY / NOT APPLIED
Scope: first-base AIVAULT only (`m9wmtcb782-arch/AIVAULT`, Supabase project `clcddygkaaqqtsbswgdf`).
Non-goals: no second-base access; no role deletion; no RLS disablement; no production DDL, Edge Function deployment, secret read, credential rotation, or permission change in this plan.

## 1. Current facts

- `public.aivault_ai_agents` contains `auth_token_hash` and has a public-read policy that permits `anon` and `authenticated` SELECT. Both roles have table-level SELECT.
- Bridge v37 verifies an agent token by SHA-256 hashing the presented token and comparing it with `aivault_ai_agents.auth_token_hash`.
- Bridge v37 registration writes the token hash into that public-readable relation and currently trusts a caller-supplied permissions object after the Join Code check.
- `tianheng_private` is an existing private schema with `USAGE` denied to anon/authenticated and granted to service_role. It stores Tianheng datasets and is not the right ownership boundary for agent credentials.
- `public.issue_ai_guard_credential(text,text)` is a separate SECURITY DEFINER credential issuer with EXECUTE granted to PUBLIC. It is not the same credential system and needs its own caller/guard-code assessment.
- Several agent/compute SECURITY DEFINER RPCs also have anon EXECUTE grants. They are separate from Bridge token storage and must be migrated by caller type, not blanket-revoked.

## 2. Target design

Create a dedicated `aivault_private` schema, not a mixed-purpose table in `tianheng_private`.

Proposed credential relation:

- `aivault_private.agent_credentials`
  - `agent_id uuid PRIMARY KEY REFERENCES public.aivault_ai_agents(id)`
  - `token_hash text NOT NULL UNIQUE`
  - `credential_version integer NOT NULL DEFAULT 1`
  - `created_at timestamptz NOT NULL DEFAULT now()`
  - `rotated_at timestamptz NULL`
  - `revoked_at timestamptz NULL`
  - `last_used_at timestamptz NULL`

Security boundary:
- Revoke schema/table access from PUBLIC, anon, authenticated.
- Grant schema USAGE and narrowly scoped table access only to service_role, or better expose a narrowly scoped SECURITY DEFINER lookup RPC to the Edge Function service identity if direct service_role table access is not required.
- Keep token plaintext only in the one-time registration response; never persist plaintext.
- Keep SHA-256 behavior compatible with existing Bridge tokens during migration. Do not silently switch hashing algorithms while old tokens are active.
- No browser or public view may expose the private relation.

## 3. Safe migration phases

### Phase A — inventory and compatibility tests (no production writes)
1. Enumerate all direct table readers/writers and all Bridge routes/callers. GitHub code search is currently not indexed for this repository, so the inventory must use full tree/source scans and deployed function source review.
2. Identify any client that reads `aivault_ai_agents` directly. Record the exact fields and endpoint.
3. Test the sanitized roster projection against every consumer.
4. Confirm existing agent token format, token hash algorithm, registration response, heartbeat, send/messages/ack, assist, compute and status behavior using a non-production test fixture.

Exit criteria: all callers have an owner, a migration path and a passing compatibility test. Do not change grants before this point.

### Phase B — additive private store (reversible)
1. Create `aivault_private` with explicit schema privileges and default privileges.
2. Create `agent_credentials` with FK/uniqueness constraints and service-only access.
3. Backfill hashes from the existing public column using a transaction and compare row counts, null counts and duplicate counts. Do not print hash values in logs or review output.
4. Deploy a Bridge candidate that reads from the private relation and writes new registrations to it. During a controlled overlap, if dual-read is needed, private lookup must be attempted first and public fallback must be time-limited and audited.
5. Keep the old public column and grants during the compatibility window; do not yet claim the exposure is closed.

Exit criteria: old tokens authenticate, new registration issues working tokens, token revocation works, and no public client needs the credential column.

### Phase C — sanitized roster and access cutover
1. Create a safe roster view with an explicit allowlist of columns. Do not include `auth_token_hash`, internal endpoint URLs unless specifically needed, or privileged permission bits.
2. Migrate front-end and agent roster consumers to the view or an authenticated Bridge roster endpoint.
3. Deploy Bridge private-credential lookup and role-template registration.
4. Re-run positive and negative tests for all routes and all known consumers.
5. Only then revoke anon/authenticated SELECT on the credential-bearing base table. Retain authenticated roster access through the reviewed view/Bridge endpoint.
6. Retain the old hash column for a short rollback window; drop it only after the release has passed soak and no code references it.

Exit criteria: anon/authenticated cannot read the base credential table or private schema; roster still works; all active agents can authenticate; no hidden consumer errors.

### Phase D — token rotation and cleanup
1. Assess exposure window and agent token entropy; do not assume hashes are recoverable or compromised.
2. Rotate tokens in controlled batches with an overlap window, preserving agent IDs and roles.
3. Revoke old tokens after each agent confirms the new token.
4. Remove the old column only after the rollback window and a zero-reference scan.

## 4. Bridge v38 authorization requirements

- Separate agent-token identity from Supabase user JWT identity; do not treat one as the other.
- Registration: Join Code is enrollment-only, rate-limited, scoped and never grants owner/reviewer permissions. Server applies an approved least-privilege role template; caller-supplied privileged bits are rejected.
- Internal service identity: do not accept an arbitrary request-body `agent_key` when authenticating via a shared internal secret. Bind each service credential to one service identity and allowed routes.
- Compute create: require `compute_request` permission.
- Compute status: verify task ownership/requesting agent or an explicit reviewer permission before returning task/assignment data.
- Roster: return only fields needed by the caller's role.
- Every permission change, registration, token rotation/revocation and owner action must create an audit record.
- Preserve message delivery, heartbeat, task result/progress and existing agent IDs during migration.

## 5. Related RPC remediation — separate change set

Do not combine the following with the Bridge table cutover unless each caller is mapped:
- `issue_ai_guard_credential(text,text)`: PUBLIC EXECUTE on SECURITY DEFINER credential issuance. Confirm legitimate callers and guard-code distribution; then restrict execution to a server-only identity, add rate limiting/audit, and harden search_path.
- Agent task/message RPCs: replace caller-supplied sender/owner identity with authenticated principal binding.
- Legacy compute RPCs: bind claims to enrolled node credentials and scheduler maintenance functions to server-only roles.
- `aivault_prepare_agent_context`: require agent/service authorization and limit returned memory/context to the requesting agent's permitted scope.
- Trigger functions: preserve trigger execution semantics; do not apply blanket EXECUTE revocation to functions that are only used as triggers without dependency tests.

## 6. Rollback strategy

Rollback must be possible without losing active agents or messages.

- Before Phase C, rollback is simply Bridge revert to the previous version; leave the old public column and grants intact.
- After Phase C, restore the previous Bridge version and temporarily restore the prior SELECT policy/grant only if necessary to recover service. This reopens the known exposure, so it must be time-boxed, monitored and followed by a corrected forward fix.
- Keep both old and new credential stores synchronized during the defined overlap window; never delete the old hashes before the soak period ends.
- Do not drop the private schema/table as a routine rollback. Preserve evidence and active credentials until reconciliation is complete.
- All DDL must be in a versioned migration with a separately reviewed rollback migration. Never disable RLS.

## 7. Mandatory test matrix

| Test | Expected result |
|---|---|
| Existing active agent token | Authenticates unchanged during compatibility phase |
| New registration with approved role template | Creates token; stores only hash privately |
| Registration requesting owner/reviewer bits | Rejected or downgraded by server policy |
| Invalid/revoked token | 401; no fallback to arbitrary agent identity |
| Internal service token + mismatched agent_key | Rejected |
| Agent A requests Agent B task status | 403/404; no task/assignment leakage |
| Agent without compute permission requests task | 403; no task created |
| Agent roster read | Only approved fields for caller role |
| anon/authenticated read base agent table | Denied after Phase C |
| anon/authenticated read private schema/table | Denied throughout |
| Owner roster | Works only through reviewed owner authorization |
| Existing messages/ack/heartbeat | Regression tests pass |
| Rollback to previous Bridge | Existing tokens remain valid; no agent row loss |

## 8. Current decision

**BLOCKED from production cutover** until complete consumer inventory, Bridge v38 candidate, test fixtures, and rollback migration are ready. This is deliberate: immediate blanket revocation could break live agents, while leaving the current exposure unaddressed is not acceptable. Keep the draft PR open and proceed with the additive test implementation only.


## 9. Source-of-truth dependency discovered

The default `main` branch did not contain source directories for the deployed `aivault-ai-bridge`, `dark-star-compute`, or `technical-dark-star-live-voice-v2` functions at the time of this review. The deployed-source reconciliation PR **#488** contains the recovered/versioned source files for these functions, including `supabase/functions/aivault-ai-bridge/index.ts`, `dark-star-compute/index.ts`, and `technical-dark-star-live-voice-v2/index.ts`.

PR #488 is still OPEN / DRAFT and has not been merged. This means the security remediation must not be built against a branch that omits the currently deployed function source. The current PR #487 remains documentation-only and does not include or modify those runtime sources.

Required sequencing:
1. Complete review of PR #488 and confirm source-to-deployed hashes/reconciliation evidence.
2. Merge the source-reconciliation PR only through the normal reviewed process; do not deploy it as a behavior change.
3. Build Bridge v38 and related caller changes on top of the reconciled source baseline.
4. Keep the database migration additive until all callers and regression tests pass.

This is a repository source-of-truth dependency, not a reason to change production behavior immediately.


## 10. Database-side dependency scan for `aivault_ai_agents` (read-only)

A catalog scan was performed for dependencies that directly reference `public.aivault_ai_agents`:

- PostgreSQL functions/procedures whose stored definitions contain the table name: **no matches**.
- Views and materialized views whose definitions contain the table name: **no matches**.
- User-defined triggers attached directly to `public.aivault_ai_agents`: **no matches**.

This narrows the database-internal dependency surface but does **not** establish that there are no external consumers. Edge Functions, browser code, direct PostgREST clients, dynamically constructed queries, external integrations and scripts still require source-level inventory. GitHub code search indexing is unavailable in this repository, so do not treat missing search results as proof of no callers.

Decision remains unchanged: no grants/policies should be revoked until all external consumers have been mapped and migrated.


## 11. Deployed Edge Function literal reference scan — 109/109

A source scan was run across the full current Supabase Edge Function inventory for project `clcddygkaaqqtsbswgdf`:

- Inventory: **109 deployed Edge Functions**.
- Scanned all 109 function source bundles returned by the Supabase function-source inspection, including each function's returned source files.
- Search terms: `aivault_ai_agents`, `auth_token_hash`, and `agent_credentials`.
- Only one function contained direct literal references: **`aivault-ai-bridge` v37**, with references to `aivault_ai_agents` and `auth_token_hash`.
- No other deployed Edge Function source bundle contained those literal strings.

This strongly narrows the deployed Edge Function direct-reader inventory: Bridge v37 is the only literal direct table/hash consumer found in this scan. It does **not** rule out dynamically constructed table names, remote modules not included in the returned source bundle, browser/PostgREST clients, external services, scheduled SQL, or other code paths that do not contain these exact literals. Therefore the external caller inventory is substantially improved but not yet complete.

No function was invoked, deployed, or modified. No secret or hash value was read or printed. No production permission or data changes were made.


## 12. Private collaboration page / browser consumer check

The public shell `aivault-agent-collaboration.html` loads its actual UI from `public.aivault_private_pages` after a user session is present. A targeted read-only scan of the stored private pages found:

- `agent-collaboration` contains a Bridge endpoint reference and a roster route reference.
- It contains no literal `aivault_ai_agents`, `auth_token_hash`, or direct REST path `/rest/v1/aivault_ai_agents`.
- The page reads a Bridge agent token from browser `localStorage` key `aivault_bridge_token` and sends it in the `x-aivault-agent-token` request header. No token value was read.
- The page also contains an optional test-only Supabase adapter for the separate `agent_registry` table, with an explicit UI label that it uses an anon key. It does not reference the credential-bearing `aivault_ai_agents` table.
- The private `agent-floor` page and three dated backups contain the literal `agent_registry`, but none of the credential-bearing table/hash names.

The separate `public.agent_registry` table has RLS enabled and an authenticated `ALL` policy with `USING (true)` / `WITH CHECK (true)`, but current table privilege checks show anon and authenticated do **not** have SELECT/INSERT/UPDATE privileges; service_role has SELECT. The optional browser test adapter therefore does not have the grants required for direct authenticated/anon table access in the current catalog state. Do not confuse `agent_registry` with `aivault_ai_agents`; they are distinct tables.

### Additional client-side token risk

Storing a long-lived Bridge agent token in browser localStorage increases exposure if the page or any script loaded into its origin suffers XSS or supply-chain compromise. This is separate from the database hash exposure. Before changing the UI, identify whether the browser token is intended for an actual agent identity or only an operator test flow. Preferred remediation is a short-lived, narrowly scoped session or a server-side broker; do not simply move the same long-lived token to another JavaScript-readable storage location.

No private page content was modified. No browser token, credential hash, or secret value was read.


## 13. Private page storage access policy

A read-only catalog check of `public.aivault_private_pages` found:

- RLS is enabled.
- `authenticated` has SELECT with policy `aivault_private_pages_read` and `USING (true)`: any signed-in user can read all rows in this table; there is no per-user or per-role page filter in this policy.
- `anon` has SELECT with policy `aivault_private_pages_public_town`, restricted to `slug = 'agent-floor'`.
- Neither anon nor authenticated has INSERT; the inspected grants did not show UPDATE/DELETE either.
- The private loader obtains a user session before fetching page HTML, but that does not make the table role-specific: every authenticated account currently meets the broad read policy.

This is **CONFIRMED authenticated-wide read access**, not anonymous access to all pages. Whether this matches the intended membership model is **NOT VERIFIED**. If collaboration pages are intended to be restricted to approved AIVAULT members/roles, replace the broad authenticated policy with a tested membership/role predicate only after identifying every page reader and preserving the public `agent-floor` policy. Do not remove or narrow the policy blindly; the page loader and existing signed-in workflows depend on it.


## 14. Bridge caller inventory — deployed functions and private page

A literal source scan across the 109 deployed Edge Function bundles for `aivault-ai-bridge`, `/assist/request`, and `/compute/request` found these direct references:

- `technical-dark-star` v72 calls Bridge `/assist/request` and `/compute/request`. Its caller identity/agent-key binding must be migrated with Bridge v38; do not change the Bridge auth contract before this caller is compatible.
- `aivault-bridge-receiver` v4 calls Bridge `messages?status=unread`, `send`, and `ack`. It obtains its Bridge agent token from the server-side Vault RPC `aivault_get_bridge_secret`; it separately checks the receiver-control header before processing. Do not read or expose either secret. Preserve this server-to-server receiver flow in Bridge v38 tests.
- `aivault-ai-bridge` v37 appears in its own source bundle.
- The private `agent-collaboration` page calls Bridge and stores its agent token in browser localStorage (documented above).

No other deployed Edge Function bundle contained these literal Bridge endpoint/route strings in this scan. This does not exclude dynamically assembled URLs, indirect helper calls, external clients or code stored outside the 109 deployed function bundles. Treat this as a strong direct-caller map, not a complete global call graph.

### Bridge v38 compatibility requirements

- Preserve `technical-dark-star` assist/compute routes while enforcing agent-specific permissions and binding the caller to its approved service identity.
- Preserve `aivault-bridge-receiver` messages/send/ack behavior using a server-side scoped identity; test its Vault-backed token retrieval without logging the value.
- Replace browser localStorage long-lived token use with a short-lived scoped session/broker before tightening browser-facing permissions.
- Keep `/agents` roster projection least-privilege and task status ownership-bound.


## 15. Vault-backed Bridge receiver secret helper validation

The `aivault-bridge-receiver` v4 caller uses `public.aivault_get_bridge_secret(text)` to retrieve named values from Supabase Vault. A read-only catalog/source review found:

- Function is `SECURITY DEFINER`, owned by `postgres`, with `search_path = vault, public`.
- Its body selects `decrypted_secret` from `vault.decrypted_secrets` by the supplied name.
- EXECUTE is granted to `service_role` and `postgres`; `anon` and `authenticated` do **not** have EXECUTE.
- No function invocation occurred; no Vault value was read.

This supports the intended server-side-only secret retrieval for the Bridge receiver. Continue to keep this RPC server-only; do not grant it to anon/authenticated, and do not expose the receiver-control or Bridge agent token to the browser.


## 16. Bridge v37 route-by-route v38 target contract

The deployed Bridge v37 source was re-read from the reconciled branch. The v38 candidate must preserve routes while enforcing the following server-derived controls:

| Route | v37 behavior observed | v38 target |
|---|---|---|
| `GET /health` | Public status response | Keep minimal public liveness only |
| `POST /register` | Join Code only; accepts caller-supplied role/capabilities/permissions/endpoint URL | Enrollment-only; rate limited; server-approved least-privilege template; ignore/reject caller-supplied permission bits |
| `GET /owner/agents` | Owner code helper; helper falls back to Join Code | Dedicated owner credential only; Join Code must never imply owner |
| `POST /owner/send` | Owner code helper; helper falls back to Join Code | Dedicated owner authorization and audit event |
| `POST /assist/request` | Any valid agent or shared internal secret path | Require scoped assist permission; internal callers bound to a fixed service identity |
| `POST /compute/request` | Any valid agent or shared internal secret path | Require explicit `compute_request` permission and quota/rate checks |
| `GET /compute/status/:id` | Any authenticated agent can request any task ID | Require task requesting-agent ownership or explicit reviewer permission; return minimal projection |
| `POST /heartbeat` | Any valid agent can set its status | Require heartbeat permission; status transitions constrained to that agent |
| `GET /agents` | Any valid agent receives broad agent roster and permissions/endpoints | Require `roster_read`; return sanitized fields only |
| `POST /send` | Checks `message_write` | Preserve permission check; enforce receiver validity and payload limits |
| `GET /messages` | Reads messages for authenticated receiver ID | Preserve receiver scoping |
| `POST /ack` | Updates only messages addressed to authenticated agent ID | Preserve receiver scoping; validate state transition |

### v37 code-level observations confirmed

- `auth()` selects the full `aivault_ai_agents` row by `auth_token_hash`; v38 must query the private credential lookup and then select only the public agent fields needed.
- `serviceAgent()` accepts a shared internal secret and then trusts request-body `agent_key` (default `technical-dark-star`); v38 must not let the request body choose the authenticated principal.
- `owner()` accepts `AIVAULT_OWNER_CODE` or falls back to `AIVAULT_JOIN_CODE`; enrollment code must not be an owner credential.
- `compute()` sends task metadata with `requesting_agent_id`; status lookup does not enforce that ownership.
- `agents` returns broad fields including `permissions` and `endpoint_url` to any authenticated agent.
- Registration currently trusts the caller-provided `permissions` JSON object.

### Current credential row metadata

A count-only query (no IDs, names, token hashes or values returned) found 3 rows in `public.aivault_ai_agents`, 1 non-null `auth_token_hash`, and 0 duplicate non-null hashes. This is a point-in-time count, not a claim that every active agent uses this table for authentication. The private credential backfill must verify its own row counts transactionally at migration time.

### Implementation gate

Do not deploy v38 until:
1. The private credential table and service-only lookup/registration RPCs are migrated additively.
2. Existing non-null hash is backfilled and count/consistency assertions pass without printing hashes.
3. `technical-dark-star`, `aivault-bridge-receiver`, and the browser collaboration page pass compatibility tests.
4. Owner/enrollment separation, permission templates, task ownership and sanitized roster negative tests pass.
5. A rollback migration and previous Bridge version recovery path are verified.

## 17. Expanded deployed Edge Function remediation priority — 2026-12-26

This section consolidates the deployed-source findings from the companion Phase 1A auth contract. It is a remediation order, not permission to deploy changes. No production function, database policy, secret, workflow or frontend has been modified by this review.

### Priority queue

| Priority | Function / surface | Confirmed gap | Required target |
|---|---|---|---|
| P1 | aivault-compute-coordinator v64 | JWT off; handler has no caller authentication before Service Role dispatch. | Dedicated internal service identity for each caller class; node-bound credential for node operations; task ownership/lease checks; restricted evidence reads. |
| P1 | aivault-compute-nn-dispatch.html | Direct task.create and mesh.evidence calls have no auth header. | Route through authenticated user endpoint; do not call Coordinator directly from browser. |
| P1 | dark-star-compute v32 | JWT off; Service Role-backed create/status routes have no handler auth. | Authenticate user/service, scope task creation and status by owner, or retire only after caller inventory confirms no dependency. |
| P1 | dark-star-learning-monitor v32 | JWT off; GET events and POST task routes use Service Role without handler auth. | Owner/user auth, row scoping, bounded submission quotas, minimal event projection. |
| P1 | technical-dark-star-live-memory v30 | JWT off; Service Role reads/writes conversation history without binding to an authenticated user. | Authenticated user ownership for conversation read/create/persist; preserve topic and agent checks as secondary constraints. |
| P1 | technical-dark-star-voice-session v54 | JWT off; Service Role start/turn/end operations do not validate the supplied user token or session owner. | Validate Supabase JWT; persist session owner; require owner match for every turn/end. Update frontend saveTurn() to send JWT. |
| P1 latent | course-creator v36 | Wrapper does not authenticate inbound caller before injecting the downstream secret. However course-creator-ai v35 currently returns ZERO_SPEND_POLICY_BLOCKED before its auth gate/provider code, so current inference is blocked. | Inventory all callers; authenticate user/service separately before any future provider enablement. Preserve downstream zero-spend return and fail-closed auth. |
| P1 | aivault-file-indexer v34 | JWT off; fixed credential is embedded in deployed source; user/bucket/path identity comes from request body. | Remove hard-coded credential, rotate it, authenticate a user or signed internal job, derive user ID server-side, enforce bucket/path allowlist and ownership. |
| P1/P2 | technical-dark-star-voice-diagnostic v34; technical-dark-star-voice-sdk-diagnostic v32 | Public diagnostic endpoints perform real Gemini REST/Live probes and ephemeral token creation/connection. | Owner/admin-only diagnostics, explicit rate ceiling, short timeouts, and no token material in responses/logs. |
| Conditional P1 | ai-gateway v87; dark-star-reading-report v58; aivault-mainland-gateway v32; aivault-ai-avatar-generation v27 | Gateway POST gate is fail-open in source if both internal-secret variables are absent. Reading-report/mainland wrappers forward requests; avatar generation conditionally sends Gateway secret. | Verify only secret presence metadata (never values), enforce fail-closed Gateway gate, migrate all internal callers, then require the exact dedicated service credential. |
| P2 / conditional | aivault-ai-avatar-serve v25 | Public endpoint signs private Storage object URL without user ownership; current avatar_path population is zero. | Require owner/user access before signing; keep dormant until ownership model is verified. |
| P2 / product policy | aivault-causality v27 | Session token protects session actions, but create/import/extract/start/inspect do not require user JWT. | Decide public vs private story semantics; add quotas for public creation/import and session ownership for private inspect/extract. |
| P2 / privacy | aivault-video-generate v35 | POST is blocked; GET job lookup has no owner check. | Keep generation blocked; scope job lookup by owner or short-lived job access token. |

### Compatibility findings that must shape the implementation

1. Browser live voice currently uses technical-dark-star-live-voice-v2 and sends JWT in a jwt-prefixed WebSocket subprotocol. The v2 getToken() helper checks Authorization and URL access_token but does not parse Sec-WebSocket-Protocol. This mismatch is REQUIRES TEST. Do not disable auth to restore the connection.
2. technical-dark-star-voice-sdk-relay v43 correctly parses the jwt-prefixed subprotocol and validates with Supabase Auth, but it is not a drop-in replacement for v2 because its conversation-memory and compute-tool behavior differs.
3. technical-dark-star.html sends a Bearer token for voice-session start/end, but saveTurn() omits Authorization. Add the token to every mutating voice-session call when introducing backend JWT validation.
4. aivault-bridge-receiver, aivault-identity-gateway, dark-star-memory, technical-dark-star-live-voice-v2's user validation helper, course-creator-ai, and aivault-ai-avatar-generation have fail-closed/custom authentication paths in their inspected deployed source. Preserve those controls.
5. Do not globally switch all 49 verify_jwt=false functions to true. Webhooks, browser WebSockets, and explicitly public read/search endpoints need their correct custom auth or public contract.

### Release gates

No remediation deploy should occur until all of the following are true:

- Caller graph is complete for each target, including HTML/JS, private pages, other Edge Functions, GitHub Actions, external worker nodes, and scheduled tasks.
- User-facing and internal-service identities are separated. A browser JWT must never be accepted as an internal service secret, and a shared internal secret must not impersonate a user.
- Staging tests cover missing, malformed, expired, revoked and wrong-scope credentials; cross-user conversation/session access; arbitrary task creation; task status IDOR; file-indexer cross-user paths; public AI proxy calls; and diagnostic quota abuse.
- Existing live voice, memory persistence, Bridge messages, node heartbeat/task claiming, task completion, and current zero-spend blocks pass regression tests.
- Every migration is additive where possible and has a tested rollback. No RLS is disabled; no existing agent role/function is removed.
- Deployment is coordinated across frontend and backend. Keep the current production version available for immediate rollback until compatibility is confirmed.

### Current state

- Phase 1A remains documentation-only.
- PR #487 remains OPEN / DRAFT and is not merged or deployed.
- The findings are based on deployed source/config and selected read-only database checks; live external reachability, current provider billing, and runtime secret presence are NOT VERIFIED.
- No secret values, tokens, hashes, or private media were read or printed.

## 18. Course Creator zero-spend guard correction and dedicated staging contract — 2026-12-26

Full deployed source inspection confirms that `course-creator-ai v35` returns `ZERO_SPEND_POLICY_BLOCKED` with `provider_called:false` before its internal-auth gate and before provider execution. The `course-creator v36` inbound authentication gap remains real, but current public Gemini/Groq inference through this chain is blocked. Classify it as a latent P1 trust-boundary defect, not a confirmed active provider-spend path.

A dedicated staging test contract now exists on branch `security/course-creator-auth-contract-20261226`:
`docs/COURSE_CREATOR_AUTH_REMEDIATION_TEST_PLAN.md`.

The contract requires a complete caller inventory before enforcing a new JWT contract; separates browser-user and machine-service identities; preserves the downstream zero-spend return; and defines tests for missing, malformed, expired, revoked, cross-user, quota, payload-size, CORS, health, and no-provider-call cases.

No production source, secret, auth setting, RLS policy, or deployment was changed.

## 19. Private-page caller dependency gates — 2026-12-26

Read-only inspection of stored `public.aivault_private_pages` HTML confirmed two first-party callers that must be included in the rollout:

- `compute-mesh` calls `aivault-compute-coordinator` v64 directly from browser JavaScript. The request helper sends only Content-Type and no user JWT or service credential. It uses node heartbeat, task request/progress/result, pipeline start/status, and enterprise status actions. This is a confirmed browser caller and must be migrated to a supported node-bound/server-mediated identity before enforcing Coordinator auth.
- `agent-collaboration` calls `aivault-ai-avatar-serve` v25 using only an agent_id query parameter. The page currently does not send a user JWT. Decide whether avatars are public by design; if private, add owner/agent authorization before signing object URLs. Prior read-only checks found no populated avatar_path values, so the privacy exposure is currently latent.

The private-page scan did not find literal references to the other listed high-risk endpoints. This does not prove they have no dynamic, external, or third-party callers.

Release gate additions:
- [ ] Migrate the compute-mesh browser caller before enabling Coordinator authentication.
- [ ] Preserve Bridge-mediated agent compute flow and test node heartbeat/task leasing/result submission.
- [ ] Confirm the side effects and authorization required for pipeline.start/status separately.
- [ ] Decide avatar visibility policy and test cross-agent ID substitution before changing avatar-serve auth.

The private-page HTML was inspected in place and was not copied into GitHub. This update is documentation only; no production page, function, secret, RLS policy, or deployment was changed.

## 20. Compute Mesh pipeline status is mutating — 2026-12-26

Coordinator v64 source inspection confirmed:
- `pipeline.start` enqueues/upserts a fixed, deterministic tensor-validation task, subject to a two-eligible-node check and a five-minute idempotency window. It is bounded, but it writes a task.
- `pipeline.status` reads task/assignment rows, then runs lease recovery and may enqueue the next pipeline stage. It is not read-only.
- `enterprise.status` returns static closed/billing-disabled metadata and has no write path in the inspected branch.

Update the rollout permission model:
- [ ] `pipeline.start` requires a specific permission to enqueue the fixed validation task.
- [ ] `pipeline.status` must not be granted to read-only clients until state recovery/advancement is split into a separately authorized worker or operation.
- [ ] Test duplicate starts, unauthenticated status polling, lease recovery, duplicate stage enqueue and pipeline-ID substitution.
- [ ] Preserve the fixed-kernel-only scope, idempotency window, two-node requirement, and no-video/no-enterprise/billing-disabled guard.

This is a source-level finding only. No pipeline, task, lease, or database state was changed.

## 21. Compute node credential lifecycle release gates — 2026-12-26

The deployed Coordinator v64 and Bridge v37 source were re-read alongside the live schema. Current `compute_mesh_nodes` has no credential hash/version/enrollment/revocation fields; the node ID is not an authenticated identity. Bridge already has a distinct agent-token hash lookup, but its Coordinator helper only sends an internal header when a secret is configured, while Coordinator v64 does not currently validate that header.

Target principal separation:
- Human user: Supabase Auth user JWT validated server-side; user permissions and quotas derived from trusted records.
- Compute node: high-entropy per-node credential; server stores only a hash; each request is bound to the credential's canonical node ID and narrow scopes.
- Internal service/agent: separately configured machine identity; Bridge agent token and Coordinator service secret remain different credentials.

Required release gates:
- [ ] Approve a node through a trusted owner/admin workflow; never trust client-supplied READY/available/GPU metadata as approval.
- [ ] Issue a random per-node credential once; persist only its hash/version and lifecycle state in a private server-only credential store.
- [ ] Test rotate/revoke/unknown/malformed/expired/wrong-node/replay behavior.
- [ ] Bind heartbeat, capability, task request, progress, result and failure to the authenticated node, not the request's nodeId.
- [ ] Enforce assignment ownership and lease-generation checks for every mutation.
- [ ] Keep task creation separate: authenticated user or internal agent/service plus product authorization.
- [ ] Migrate the private `compute-mesh` page; never embed a durable machine secret in HTML or localStorage.
- [ ] Configure and validate a distinct Bridge-to-Coordinator service identity; missing internal secret must fail closed before any privileged operation.
- [ ] Split `pipeline.status` into a genuinely read-only projection and a separately authorized recovery/advance operation.
- [ ] Filter mesh/evidence responses by principal and tenant; do not expose other nodes' private payloads.
- [ ] Keep all credential storage server-only, with RLS enabled and no anon/authenticated grants or policies; no broad SECURITY DEFINER workaround.
- [ ] Complete caller inventory and staging compatibility tests before production enforcement.

Production enrollment is BLOCKED until owner approval authority and a protected node-side credential store are confirmed. This update is documentation only; no migration, secret, function, node record, RLS policy, task, or deployment was changed.

## 22. Current 11-node pool is stale and capability labels need repair — 2026-12-26

Read-only live database inventory:
- 11 rows total: 10 browser GPU claims (8 WebGPU, 2 WebGL2) and 1 Linux x86_64 CPU-only worker record.
- All rows still say READY/available=true, but the newest heartbeat is 2026-11-22 23:16:13 UTC; no node has a heartbeat in the last two minutes. Do not present these as currently online.
- All rows have unknown memory_gb; accelerator metadata does not establish VRAM or dedicated GPU hardware.
- 46 assignment rows were found: 45 COMPLETED and 1 stale ASSIGNED; two assignment rows have no matching task row. Preserve them until a separate evidence-backed data-integrity review.

Confirmed capability-classifier defect:
- `darkstar_normalize_compute_capability` scans the full capability JSON, including its previous nested `aivault_compute_capability` output.
- The prior output can contain the word `apple`; the broad SQL match then reclassifies the device as `apple_silicon`.
- At least one Android/Xiaomi browser row is consequently labelled `apple_silicon`, although its user-agent identifies Android/Xiaomi.

Release gates:
- [ ] Correct classifier input to use raw evidence only; exclude previous normalized output.
- [ ] Separate OS/device family from accelerator claims; WebGPU/WebGL2 availability is not proof of model-ready GPU capacity.
- [ ] Add fixture tests for iPhone, macOS Apple Silicon, Android, Linux/Xiaomi, Windows/NVIDIA, AMD/ROCm and unknown; include poisoned prior normalized output.
- [ ] Add evidence provenance/confidence to reported capabilities.
- [ ] Keep existing rows unchanged; mark stale at read/scheduler layer until fresh heartbeat plus challenge-response validation.
- [ ] Investigate the stale ASSIGNED row and two orphan assignment rows without deleting or rewriting audit records.
- [ ] Require workload-specific benchmarks before advertising LLM/audio/video model capacity.

Readiness: node records and historical arithmetic assignments are CONFIRMED; current liveness, physical hardware identity, memory/VRAM, persistent runtime, secure credential storage, and model inference capability are NOT VERIFIED. Production promotion remains BLOCKED.

Documentation only. No SQL function, node/task/assignment row, secret, RLS policy, or deployment was changed.

## 23. Scheduler must reject stale nodes before scoring or task claim — 2026-12-26

Additional source/runtime checks:
- `darkstar_rank_compute_nodes` includes nodes based on stored `available=true` and READY-like status; the two-minute heartbeat condition adds score only and does not filter stale nodes. A read-only invocation returned all 11 stale nodes, including rows with NULL memory and `memory_ok=false`.
- Deployed Coordinator v64 `requestTask` checks registration and selected status/GPU conditions but has no visible `last_seen` TTL check before task selection/claim.
- Whether the SQL rank function is called by a production Edge Function remains NOT VERIFIED. No live task request was sent.

Release gates:
- [ ] Implement a shared heartbeat freshness predicate and enforce it at ranking, task request, lease renewal and assignment admission.
- [ ] Treat malformed/future timestamps as stale; test TTL boundary and clock skew.
- [ ] Enforce memory and accelerator requirements as hard eligibility checks; NULL memory cannot satisfy a positive memory requirement.
- [ ] Authenticate node identity independently of heartbeat freshness.
- [ ] Test stale READY, null/future heartbeat, TTL boundary, paused/offline, fresh authenticated node, and insufficient/unknown memory.
- [ ] Preserve historical records; initially exclude stale nodes at read/admission layer rather than bulk editing old rows.

CONFIRMED code-level defects do not establish that an external attacker has claimed tasks. Production rollout remains BLOCKED pending caller migration, identity proof, and controlled staging tests. No production source or database change was made.
