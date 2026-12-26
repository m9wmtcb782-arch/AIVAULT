# Dark Star Caller & Authentication Inventory — Phase 1B

**Status:** PARTIAL INVENTORY / REVIEW ONLY  
**Repository:** `m9wmtcb782-arch/AIVAULT`  
**Supabase project:** `clcddygkaaqqtsbswgdf`  
**Checked:** 2026-12-26  
**No production changes, migrations, secret reads, or deployments were performed.**

## 1. Findings at a glance

| Entry point | Deployed state | Authentication evidence | Phase 1 decision |
|---|---|---|---|
| `technical-dark-star` | ACTIVE v72, `verify_jwt=false` | No visible inbound `auth.getUser()` or caller identity verification in deployed handler; Service Role REST helper | BLOCK all new tools; caller inventory first |
| `technical-dark-star-autonomous-loop` | ACTIVE v35, `verify_jwt=false` | Checks a downstream identity response for expected agent ID, but this is not proof of the inbound caller; Service Role internal calls | BLOCK new external tools |
| `technical-dark-star-voice-session` | ACTIVE v54, `verify_jwt=false` | No visible inbound JWT verification; accepts start/turn/end/token and writes session/turn rows with Service Role | HIGH PRIORITY BLOCK |
| `technical-dark-star-live-voice-v2` | ACTIVE v45, `verify_jwt=false` | Calls Supabase Auth `getUser(token)`; accepts Authorization, WebSocket subprotocol, and legacy query-string `access_token` | Keep current auth; remove query token only after client migration |
| `technical-dark-star-live-voice` | ACTIVE v41, `verify_jwt=false` | Calls Supabase Auth `getUser(token)`; token extractor accepts legacy query-string `access_token` | Keep current auth; migrate client transport |
| `aivault-compute-coordinator` | ACTIVE (deployed) | Previously audited: no inbound caller authentication; internal privileged database access | Do not add new callers until contract migration |
| `aivault-ai-bridge` | ACTIVE (deployed) | Previously audited: some routes use agent auth, but registration/permissions and task status have ownership gaps | Do not treat as trusted broker |

The `verify_jwt=false` value means the Supabase platform does not enforce JWT verification at the function gateway. A function can still implement its own authentication; the table above distinguishes those cases.

## 2. Repository caller evidence

### Browser / digital-human clients

1. `technical-dark-star.html` (main Dark Star UI)
   - Calls `/technical-dark-star/learning/retrieve`, `/learning/observe`, and `/image/generate`.
   - The inspected fetch calls send JSON content type but no Authorization bearer header.
   - Also calls the AI Gateway with an optional bearer token. The Gateway token does not automatically authenticate separate calls to the Dark Star function.
   - These are active UI paths that must be migrated before enforcing authentication on the legacy function.

2. `dark-star-learning-console.html`
   - Calls `GET /technical-dark-star/health`, `GET /pipeline`, and `POST /task`.
   - Its request helper sends JSON headers and does not attach a Supabase access token.
   - It is a direct unauthenticated caller of the privileged Dark Star entrypoint.

3. `dark-star-learning-console-live.html`
   - Calls `/technical-dark-star/health`, `/dark-star-learning-monitor/events`, and `/dark-star-learning-monitor/task`.
   - Its shared request helper does not attach Authorization by default.
   - Must be included in the caller migration plan; do not assume the page is read-only because it can submit tasks.

4. `technical-dark-star-live-session.js` (loaded by `technical-dark-star-live-video-test.html`)
   - Connects to `/functions/v1/technical-dark-star-live-voice-v2`.
   - Obtains/refreshes the user's Supabase access token.
   - Appends `access_token` to the WebSocket URL query string.
   - Server currently validates the token with Supabase Auth `getUser`; move to a short-lived, one-time WebSocket ticket or another transport that does not place the long-lived bearer token in the URL.

5. `technical-dark-star.html` embedded realtime voice client
   - Connects to `/technical-dark-star-live-voice-v2`.
   - Uses the same Supabase session for WebSocket authentication, but still puts the bearer token in the URL query string.
   - Calls `/technical-dark-star-voice-session` for `start`, `turn`, and `end`.
   - `startSession()` conditionally sends Authorization when a token exists; `saveTurn()` sends no Authorization header. The deployed session function currently does not verify either caller.
   - This mismatch is a high-priority migration item: authenticate every session action and bind the session row to the verified user.

6. `js/aivault-dark-star-live-client.js`
   - Connects to `/functions/v1/technical-dark-star-live-voice`.
   - Reads the Supabase access token from the browser's Supabase auth storage.
   - Appends `access_token` to the WebSocket URL query string.
   - This is a legacy credential transport: URLs can be retained in browser/network diagnostics and proxy logs. Do not expand it to new tools.

7. `aivault-dark-star-digital-human.html`
   - Calls the legacy live voice function and other digital-human endpoints.
   - Contains browser-authenticated fetches for photo/avatar operations.
   - Must be included in a future exact route-by-route caller map before any shared client contract is changed.

8. `aivault-agent-collaboration.html`
   - Public shell loads private collaboration content via `aivault-private-loader.js`.
   - The actual agent floor / roster implementation is stored outside the visible HTML shell. The full caller inventory is therefore incomplete until the private content and connected runtime callers are inventoried.

### Existing experimental runtime skeleton

- `aivault/controllers/dark-star/edge-index.ts` accepts POST and runs `runOnce`; no authentication check is visible in the skeleton.
- `aivault/controllers/dark-star/scheduler.sql` contains a commented pg_cron trigger example with a placeholder scheduler token. It is not proof of an active schedule and must not be applied as-is.
- `aivault/controllers/dark-star/README.md` labels this controller skeleton-only and not live. It also contains a cross-base outbox description; this OpenClaw project must not enable or call that path.

## 3. Internal dependency map observed in deployed Dark Star source

The deployed `technical-dark-star` source references:
- `ai-gateway` for model routing.
- `aivault-ai-bridge` for agent/compute collaboration.
- `aivault-compute-coordinator` for compute task dispatch.
- `dark-star-image-generation` for image generation.
- `crossbase.ts` / `/crossbase` handler exists in the deployed function bundle.

The OpenClaw integration must not call, modify, enable, or deploy the cross-base route. The presence of that route is recorded only as a code-review finding; the second-base repository/runtime was not accessed.

## 4. Source-of-truth drift

At the checked `main` commit, the recursive repository tree contains the `technical-dark-star` source folder but does not contain matching folders for several deployed functions, including:
- `technical-dark-star-autonomous-loop`
- `technical-dark-star-live-voice`
- `technical-dark-star-live-voice-v2`
- `technical-dark-star-voice-session`
- `aivault-ai-bridge`

This means deployed code can be inspected through Supabase, but its exact source/deployment provenance is not currently represented by matching source folders on `main`. This is a reproducibility and rollback blocker. Do not overwrite deployed functions from stale or absent repository source. First export/compare the exact deployed source, identify the owning commit or controlled recovery artifact, and reconcile through a review PR.

## 5. OpenClaw integration implications

OpenClaw's Gateway is a privileged control plane. Its own documentation states that users sharing one Gateway share its tool authority; it recommends separate trust boundaries for mutually untrusted tenants. Its tool policy supports per-agent allow/deny rules and sandbox profiles, but installing a plugin executes code in the Gateway process. Therefore:
- Use one dedicated AIVAULT Gateway trust domain, not a public shared Gateway.
- Keep the Gateway private and require authenticated operator access.
- Do not expose Gateway administration to ordinary agent sessions.
- Begin with only AIVAULT broker-mediated read-only tools.
- Keep shell/exec, browser write actions, plugins, account registration, external messaging, and node execution disabled until separately reviewed and approved.
- A skill describes a workflow; it never grants permission by itself.

References:
- OpenClaw tool and agent permissions: https://github.com/openclaw/openclaw/blob/main/docs/gateway/security/tool-permissions.md
- OpenClaw multiplayer trust boundary: https://docs.openclaw.ai/start/multiplayer
- OpenClaw exec approvals: https://github.com/openclaw/openclaw/blob/main/docs/tools/exec-approvals.md


## 6.1 GitHub Actions scheduler and service-caller inventory (main)

The `main` tree contains **63 workflow YAML files** at this inspection. This is a workflow inventory, not proof that every workflow is enabled or has run successfully.

### Recurring agent/pool schedules found

| Workflow | Schedule | Script / observed target | Implication |
|---|---|---|---|
| `agent-degree.yml` | Every 30 minutes at :22 and :52 | `.github/scripts/degree_setup.py`; Supabase Management API + `dark-star-ebook-ingest?feature=degree` | Background worker with privileged DB and Edge Function access |
| `agent-lab.yml` | 3 times daily | `.github/scripts/lab_run.py`; `dark-star-ebook-ingest?feature=degree` | Lab agent workflow; Docker sandbox is separate from Dark Star runtime |
| `agent-learn.yml` | Every 10 minutes | `degree_setup.py`; learning / degree pipeline | High-frequency background scheduler |
| `agent-research.yml` | Every 30 minutes at :19 and :49 | `research_run.py`; `dark-star-ebook-ingest?feature=research` | Background research worker |
| `agent-watch.yml` | Daily | `watch_video.py`; `dark-star-ebook-ingest?feature=degree` | Media ingestion worker |
| `city-reading.yml` | Twice per hour | `city_reading.py`; Supabase REST/RPC directly | Separate no-LLM reading and memory writer |

The scripts above reference repository secrets and/or retrieve the project's API key through the Supabase Management API. This audit inspected source only; it did **not** read secret values, query runtime credentials, or execute any workflow. Treat these workflows as privileged service callers and include them in future service-role minimization.

### Deployment workflow hazard

`.github/workflows/deploy-compute-coordinator.yml` has a `push.paths` trigger for `supabase/functions/aivault-compute-coordinator/**`, without an explicit `main` branch filter, and deploys with `--no-verify-jwt`. A matching push on a feature branch may therefore trigger a production deployment using the repository's Supabase deployment secret. This was not triggered by this PR because it does not modify that function directory. Do not modify this workflow in this PR; create a separate reviewed release-guard change before relying on branch isolation.

`.github/workflows/deploy-agent-access-probe.yml` is manual-dispatch deployment only in the inspected source. The controlled TinyFish workflow is also manual-dispatch and pins checkout to `feat/free-token-resource-pool`; it is not a general Dark Star caller.

### What this does not prove

- Workflow files existing in `main` does not prove they are enabled, currently scheduled, or successful.
- Script source references do not prove the current repository secret values, actual runtime identity, or current Supabase authorization behavior.
- These pool/learning workflows are not the same as callers of `technical-dark-star`; they call separate ingestion and data paths.

## 6. Caller inventory gaps

The database currently has at least two different task identity models:
- `public.tasks`: UUID task ID, `project_id`, `created_by` UUID, and lower-case task statuses.
- `public.agent_tasks`: text task ID, text `owner_id` / `created_by`, and upper-case agent-task statuses.

They are not interchangeable. The current dark-star tool policy deliberately accepts a trusted task context, but the correct authoritative task source and owner/tenant relationship for each Dark Star caller are NOT VERIFIED.

The current row-level data inventory narrows this further:
- `agent_tasks` contains 14 rows; all have literal `owner_id = 'owner'`. `created_by` values are the labels `technical-dark-star`, `owner`, and `darkstar`, not Auth UUIDs.
- `public.tasks` contains one row with `created_by IS NULL`; `project_members` and `profiles` currently contain zero rows.
- This is insufficient to bind any existing Dark Star task to a verified Auth user. Do not infer the owner from the literal `owner` value.

The live RLS policy inventory adds a further blocker:
- `agent_tasks_auth_all` grants every authenticated user ALL operations with `qual=true` and `with_check=true`.
- `agent_task_members_auth_all` grants every authenticated user ALL operations with `qual=true` and `with_check=true`.
- `agent_messages_auth_read` permits SELECT with `qual=true` for authenticated users.
- By contrast, `tasks` read/write policies are scoped through `is_project_member(project_id)`, and project ownership/membership maps to authenticated user UUIDs.

Therefore `agent_tasks` / `agent_task_members` / `agent_messages` must NOT be treated as trusted owner/tenant authorization evidence for the OpenClaw broker. Do not change these policies as part of this PR; first inventory consumers and design a separately scoped authorization path. `public.tasks` is a possible source for owner/project authorization, but Dark Star task linkage and assignment semantics still need verification.

The following are NOT VERIFIED and remain required before changing any deployed route:
- Every browser page / private page that calls `technical-dark-star`, `technical-dark-star-voice-session`, Bridge, or Coordinator.
- All GitHub Actions workflows, cron jobs, external bots, and service-to-service callers.
- Whether any existing client sends an internal header or a legacy token in the URL.
- Exact deployed caller authentication, owner/task binding, rate limits, and audit behavior for each Bridge / Coordinator route.
- Current live database ownership relationships for voice sessions and turns.


## 6.2 Private Pages caller map (read-only SQL inspection)

The public collaboration shell loads authenticated HTML from `public.aivault_private_pages`. The page HTML itself was not copied into this report; a read-only SQL query extracted only function endpoint paths and occurrence counts.

| Private page slug | Referenced Edge Function paths |
|---|---|
| `agent-collaboration` | `aivault-collaboration-dispatch`, `aivault-ai-bridge`, `aivault-collaboration-directory`, `aivault-agent-collaboration-chat`, `aivault-ai-avatar-serve` |
| `agent-floor` | `dark-star-ebook-ingest`, `aivault-weather` |
| `agent-roster` | `dark-star-ebook-ingest` |
| `compute-mesh` | `aivault-compute-coordinator` (3 references) |

The inspected private pages do not contain a direct reference to `functions/v1/technical-dark-star`, `technical-dark-star-voice-session`, or `technical-dark-star-autonomous-loop`. This is limited to those stored HTML page bodies; it does not rule out indirect callers, scripts loaded by those pages, or external services.

The table's current RLS policies are broader than the loader comment suggests:
- `aivault_private_pages_public_town`: role `anon`, SELECT only where `slug = 'agent-floor'`.
- `aivault_private_pages_read`: role `authenticated`, SELECT with `qual=true` for all rows.
The intended public/private classification of `agent-floor` and the need for per-user page isolation are NOT VERIFIED. Do not change these policies in this PR; classify the stored content and inventory consumers before any RLS change.

## 6.3 Existing task tables are not currently safe ownership authorities

Read-only schema/policy inspection found:

| Table | Relevant fields | RLS policy finding | Decision |
|---|---|---|---|
| `agent_tasks` | `task_id`, `owner_id`, `status`, `created_by` | Authenticated policy is `USING (true)` / `WITH CHECK (true)` | Not a verified per-user task boundary |
| `agent_subtasks` | `subtask_id`, `parent_task_id`, `assigned_agent`, `status` | Authenticated policy is `USING (true)` / `WITH CHECK (true)` | No user ownership boundary |
| `aivault_pool_agent_tasks` | pool task and review fields | Authenticated policy checks app_metadata role owner/admin | Role gate only; not an end-user task ownership record |
| `compute_mesh_tasks` | `task_id`, `type`, `status`, `payload` | RLS enabled; no client policies | Service-only data, but no user/tenant ownership column in inspected schema |

Consequently, the new caller-auth adapter deliberately accepts an injected `taskAccess.resolve(userId, taskId)` dependency, but there is **no approved production resolver yet**. Do not wire it to `agent_tasks.owner_id` without verifying the identity semantics and introducing a real owner/tenant mapping. Do not widen any RLS policy to make this work.

Supabase Auth documentation confirms that server-side `getUser()` retrieves a verified user object, while authorization must separately be enforced through row ownership and RLS; user-editable `user_metadata` must not be used for authorization. See https://supabase.com/docs/guides/auth/users and https://supabase.com/docs/guides/database/postgres/row-level-security.


### Private-page access caveat

The same read-only policy/grant inspection found that `aivault_private_pages` has SELECT grants for both `anon` and `authenticated`, and an anon SELECT policy scoped to `slug = 'agent-floor'`. Therefore the `agent-floor` HTML slug is not strictly authenticated-only at the database policy layer, despite the public loader's generic “login required” comment. This report did not retrieve or disclose the page HTML. Review the page's content classification and intended public access separately; no RLS or grants were changed here.

### Task-ownership mapping conclusion

Other project-scoped tables exist (`projects`, `project_members`, `tasks`) with membership-aware RLS, but no evidence yet links Dark Star's task IDs to those project task IDs. They must not be assumed to be the correct Dark Star task authority. `owner_identities` is a biometric/identity-verification domain table, not a generic task ownership map, and is excluded from this integration.

## 7. Safe migration plan

1. Freeze tool expansion on unauthenticated entry points.
2. Complete caller inventory from public repository, private Pages content, deployed functions, and workflow definitions.
3. Add an independent owner-authenticated tool broker with a fixed server-side tool catalog; never expose Service Role to OpenClaw.
4. Use verified Supabase Auth `getUser(token)` to construct trusted principal context; never trust body-supplied owner, tenant, agent, task, risk, cost, or scopes.
5. Bind each operation to owner + tenant + agent + task + exact tool scope.
6. Migrate clients to short-lived one-time WebSocket tickets before removing legacy query-token support.
7. Add negative tests for anonymous, expired, replayed, cross-owner, cross-tenant, cross-agent, cross-task, scope escalation, forged approval, and paid/trial/unknown tools.
8. Deploy only as a separate, isolated function after tests and explicit release approval. Do not flip `verify_jwt` on legacy routes until all callers are accounted for.

## 8. Current implementation artifact

The same branch now contains two isolated prototypes with offline tests.

### Tool policy — `dark-star-tool-policy-v1.ts`
- Accepts only a trusted server-constructed caller context.
- Binds owner, tenant, Dark Star agent, task, and tool scope.
- Uses a server-owned catalog rather than model-supplied risk/cost.
- Permits only `READ_ONLY` + `FREE` tools in Phase 1.
- Rejects disabled, unknown, write, external-side-effect, identity/financial, paid, trial, unknown-cost, malformed, oversized, and dangerous-key inputs.

### Trusted caller context builder — `dark-star-caller-auth-v1.ts`
- Accepts the Authorization header as an explicit input; the caller must pass only the HTTP Authorization header, never a URL query token.
- Delegates token verification to an injected Auth adapter that must call Supabase Auth `getUser(token)`; it never trusts decoded JWT claims.
- Resolves task ownership, tenant, and allowed tool scopes through an injected trusted server-side resolver; it does not yet validate task status.
- Fixes the agent identity to `technical-dark-star`; request-body agent/tenant/scope values are not accepted.
- Filters granted scopes to read-only `tool:*.read` scopes and rejects missing/invalid tokens, unknown tasks, malformed grants, and cross-owner access. Active-task status enforcement remains a required pre-deployment test.

This is a prototype, not a deployed HTTP endpoint. It does not yet implement the concrete Supabase Auth client or database task resolver; those must be supplied by a new isolated Edge Function after the real task/tenant schema and caller inventory are verified. WebSocket clients still require a one-time ticket flow; this helper is not a direct WebSocket solution.
