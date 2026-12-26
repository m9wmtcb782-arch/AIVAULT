# Dark Star owner binding v1 — SQL proposal (NOT DEPLOYED)

Status: DESIGN ONLY / NOT VERIFIED IN ISOLATED POSTGRES / NOT APPLIED.

## Why this is needed

Current production data does not provide a trustworthy user-to-Dark-Star owner mapping:

- `agent_tasks`: 14 rows; every `owner_id` is the literal default `owner`. `created_by` contains only the labels `technical-dark-star`, `owner`, and `darkstar`, not Supabase Auth UUIDs.
- `agent_tasks.created_by` has no FK to `auth.users`; the table's authenticated RLS policy allows ALL rows and writes with true predicates.
- `agent_task_members` and `agent_subtasks` also have broad authenticated ALL policies; `agent_messages` has authenticated SELECT true.
- `public.tasks`: one row, `created_by` is NULL; project membership has zero rows.
- `public.profiles`: zero rows.
- Therefore neither the legacy agent task tables nor the generic task table can establish an authenticated owner binding for Dark Star.

## Proposed table

`public.dark_star_runtime_owner_bindings` maps a verified `auth.users.id` to the fixed agent `technical-dark-star`. New rows start as `pending`; they cannot become `active` without an explicit approving Auth user and timestamp. The first allowed scopes are limited to `tool:status.read` and `tool:memory.read`.

The table is RLS-enabled, has no anon/authenticated grants or policies, and grants only SELECT/INSERT/UPDATE to service_role. The isolated prototype `dark-star-owner-binding-resolver-v1.ts` implements the fail-closed decision logic behind injected adapters: every request must call Supabase Auth `getUser(token)`, then require an active, approved binding whose `owner_user_id` equals the verified user ID. It rejects pending/revoked/unapproved bindings and scopes outside the initial read-only allowlist. The Supabase REST adapter prototype `dark-star-owner-binding-supabase-adapter-v1.ts` now supplies the two injected dependencies: it verifies a caller token through `/auth/v1/user` and reads the binding through a server-only service-role REST request filtered to that verified user and fixed agent. It does not log or return the service key. The HTTP endpoint is still not implemented. The resolver never accepts owner IDs, status, or scopes from request JSON.

## Bootstrap remains intentionally unresolved

No owner UUID is inserted or guessed. No existing account is auto-promoted. A separately reviewed owner bootstrap procedure must establish the initial binding using an authenticated, authorized approval path. Until then the broker must fail closed and must not grant access.

## Files

- `DARK_STAR_OWNER_BINDINGS_V1_PROPOSAL.sql`: proposed DDL, not in Supabase migrations.
- `DARK_STAR_OWNER_BINDINGS_V1_ROLLBACK.sql`: exact table rollback.
- `dark-star-owner-binding-resolver-v1.ts` and its test: dependency-injected resolver prototype, NOT DEPLOYED.
- `dark-star-owner-binding-supabase-adapter-v1.ts` and its test: server-only Supabase Auth / REST adapter prototype, NOT DEPLOYED.

## Validation still required

- Run the DDL and rollback in an isolated PostgreSQL instance with Supabase roles/auth schema.
- Verify FK behaviour, constraints, grants, RLS state, and service_role access.
- Add integration tests for missing, pending, active, revoked, cross-user, and scope-escalation cases.
- Define the explicit initial owner approval ceremony.
- Only then create a separately authenticated read-only broker Edge Function.

No production DB, RLS, Edge Function, secret, or deployment was changed.
