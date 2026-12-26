# First-Base Deployed Compute / Agent Security Snapshot

Date: 2026-12-26
Project: `clcddygkaaqqtsbswgdf`
Repository scope: `m9wmtcb782-arch/AIVAULT` only
Purpose: reconcile live Edge Function inventory with PR #492 design.
This is a source/configuration review of deployed function snapshots. No endpoint was invoked with a mutation payload. No secrets or environment values were read.

## 1. Deployed function inventory (CONFIRMED)

The Supabase Edge Function inventory reports these relevant functions as ACTIVE:

| Function | Version | Platform verify_jwt | Deployed source SHA |
|---|---:|---:|---|
| `aivault-compute-coordinator` | 64 | false | `845f9395cdd0a33f5c86d9202306acefdd39e340e31a2a34f279f404eb2e7a05` |
| `dark-star-compute` | 32 | false | `0afdfae32e7ea6f38594de83d26ea7a41a66faa9ee25d457bb54b76b20ddb351` |
| `aivault-ai-bridge` | 37 | false | `ce9b7ad6d7ae4e79785facf7505093287787036784419adcc14490fd1ceb0fc8` |
| `technical-dark-star-live-voice-v2` | 45 | false | `6e2b0e62902c84ac1619c479a7519f2c329f8764b587e8cb6ef361f09250f025` |
| `technical-dark-star` | 72 | false | `e72e775be519a483d1f76159b24eace52b800cbdb14674040d1268cc32af5da5` |
| `cognitive-engine` | 53 | false | `e59adb25d6d9b21a772cb3902ef24a44b78804e7f33e25058cd723bb6063d4ab` |
| `technical-dark-star-autonomous-loop` | 35 | false | `61bb30407063ea0b90547294b781bf347286de0619cb27ea10a43cb10722f5df` |
| `technical-dark-star-voice-session` | 54 | false | `874b6b053e8c99d4bf03c5bb7a8b770f8a9dca219230bf22cd0b989bbe46d22c` |
| `aivault-compute-mesh` | 36 | true | `0b34ec77f717fc01e499bdba01fa5259517d63dd785891e9c44eae39998088e7` |
| `free-discovery-search` | 24 | true | `e1316d9af9304eee85dabc4a3862ff8a7d9fd86a551bc2aff428f7e700d0d3cb` |

Platform `verify_jwt` is only a gateway setting. It does not prove that a function's internal route-level authorization is correct.

## 2. Existing owner-authenticated compute service — reuse candidate

Deployed `aivault-compute-mesh v36` is materially different from the unauthenticated mesh Coordinator:

- Platform JWT verification is enabled.
- The handler independently calls Supabase Auth `getUser(token)` and rejects missing, invalid, or anonymous users.
- Node lookup is scoped by `user_id = authenticated user.id`.
- Actions: `register`, `heartbeat`, `pause`, `resume`, `claim-task`, `submit-result`.
- It uses the legacy `aivault_compute_nodes` / `aivault_compute_tasks` model.
- It is explicitly restricted to fixed `compute_test` task type/version 1 and states that it never executes arbitrary JavaScript, shell, or remote WASM.
- Node IDs may be supplied as a row ID, but lookup is additionally scoped to authenticated `user_id`; this is not the same as the unowned caller-supplied node ID pattern in the newer Coordinator.
- The legacy node service should be treated as a controlled owner-facing enrollment/consent reference, not silently replaced. Its task schema is too narrow to become the general model/voice/video execution queue without a separately reviewed migration.

Recommendation: preserve this function and its user controls. Consider reusing its authenticated owner-scoping pattern for a new versioned enrollment API, while retaining the new lease model for the general compute mesh.

## 3. Unauthenticated Coordinator remains the primary mesh blocker

Deployed `aivault-compute-coordinator v64` has platform JWT verification disabled. Its deployed source constructs a Service Role client and the request handler shown in the snapshot parses JSON and dispatches actions without an inbound JWT or node-credential verification step.

Actions include:
- `node.register`, `node.heartbeat`, `node.capability`
- `task.create`, `task.request`, `task.progress`
- `task.result`, `task.completion`, `task.failure`
- `mesh.pool`, `mesh.status`, `mesh.evidence`

The deployed CORS allowlist is not authentication. The source has no handler-level proof binding the supplied node ID to an authenticated owner or node credential.

Impact: do not add new general-purpose workloads to this route. Do not switch platform JWT on yet because known server and browser callers have not been migrated. Build a separate authenticated v1 API and migrate callers in stages.

## 4. Dark Star compute adapter

Deployed `dark-star-compute v32` has platform JWT verification disabled. Its source conditionally sends `x-aivault-internal` and Bearer headers to Coordinator only when `COMPUTE_COORDINATOR_SECRET` exists. The Coordinator source does not verify those headers in its request dispatcher.

The adapter therefore cannot currently establish an authenticated trust boundary with Coordinator. Environment configuration was not inspected; do not assume the secret exists or is absent.

## 5. Bridge v37

Deployed `aivault-ai-bridge v37` has platform JWT verification disabled. Source-level observations:
- Agent token lookup hashes the presented token and queries `aivault_ai_agents.auth_token_hash`.
- Internal auth compares the supplied internal header/Bearer token against a configured secret.
- `serviceAgent()` first accepts a matching agent token; after that fails, it can accept a valid internal credential and then select an agent by caller-supplied `agent_key` (defaulting to technical-dark-star).
- It exposes compute request and task status routes.
- The status path queries task/assignment data using the requested task ID; task ownership binding must be verified before treating it as safe.
- Its coordinator call sends the internal secret only if configured; Coordinator does not validate it in its current deployed source.

Do not remove this compatibility path until every server caller has a replacement identity. The new API must use distinct producer identities and route scopes; caller-supplied `agent_key` must never itself confer authority.

## 6. Live Voice v2

Deployed `technical-dark-star-live-voice-v2 v45` has platform JWT verification disabled. Its source does call Supabase Auth `getUser(token)` in its own request flow, so it has handler-level user authentication despite the platform setting.

However, its Coordinator dispatch code sends the literal `x-aivault-internal: dark-star-sandbox` when creating a compute task. Coordinator does not validate that header. This literal is public source text and cannot serve as a secret. Migrate this producer to a dedicated backend identity before relying on it for privileged task creation.

## 7. Cognitive Engine and autonomous loop

### Cognitive Engine v53
- Platform JWT verification is disabled.
- Source handler accepts POST JSON and forwards `message`, optional `owner_id`, and `topic_id` into its cognitive pipeline.
- The visible HTTP entrypoint does not validate an inbound user JWT before invoking the pipeline.
- It uses Service Role for backend data and calls AI Gateway.
- `owner_id` from the request body is not proof of owner identity.

### Technical Dark Star Autonomous Loop v35
- Platform JWT verification is disabled.
- The visible entrypoint routes GET root/health and POST task execution paths without an inbound user or producer identity check.
- It uses Service Role for internal Supabase calls and calls the Technical Dark Star function.
- It must not be treated as a trusted scheduler until a backend producer credential and explicit task scope are enforced.

These findings do not imply a production incident. They identify missing authentication boundaries in the deployed source snapshot.

## 8. Voice session function — separate high-priority security review

Deployed `technical-dark-star-voice-session v54` has platform JWT verification disabled. Its source:
- Does not call Supabase Auth `getUser`.
- Uses Service Role (or Supabase secret key fallback) to write voice session and turn records.
- Accepts `start`, `turn`, `end`, and `token` actions without a user/session ownership check in the visible handler.
- `end` updates a session by supplied session ID.
- `turn` inserts a turn using supplied session ID.
- `token` returns relay connection information without an authenticated user binding.

This function is not the compute scheduler, but its session ownership and relay-token behavior should be reviewed before production voice use. Do not alter it as part of PR #492 without a separate regression plan and explicit approval.

## 9. Free discovery is deployed but must remain blocked pending cost/terms verification

Deployed `free-discovery-search v24` has platform JWT verification enabled and handler-level checks for:
- a server-only runner secret of at least 32 characters,
- `AIVAULT_DISCOVERY_ENABLED=true`,
- `AIVAULT_TINYFISH_ENABLED=true`,
- `AIVAULT_TINYFISH_TERMS_APPROVED=true`,
- allowlisted agent IDs and regions,
- bounded request size and result count,
- account-wide quota lease before provider request.

The source contains comments describing this function as isolated/not deployed, but the Supabase function inventory reports it ACTIVE. This is a source comment / deployment-state mismatch.

Environment values were intentionally not read. Therefore actual enabled/disabled state and quota availability are NOT VERIFIED. TinyFish pricing/free-tier eligibility and current terms are also NOT VERIFIED. Under the user's zero-cost constraint, do not enable the provider or assume it is free. The endpoint should remain operationally blocked until price, terms, quotas, and explicit owner approval are verified.

## 10. Updated architecture decision

1. Preserve `aivault-compute-mesh` as the owner-authenticated legacy compute-test path.
2. Keep `aivault-compute-coordinator` as legacy compatibility only; do not add sensitive new workloads.
3. Build the new v1 node/lease API as a separate function with handler-level authentication.
4. Migrate `dark-star-compute`, Bridge, Live Voice v2, autonomous loop and browser workers to distinct least-privilege producer/node identities.
5. Treat Cognitive Engine and voice-session as separate auth workstreams; do not bundle their behavior changes into the compute-core migration.
6. Keep resource discovery in metadata-only mode until provider price/terms are independently verified and a zero-cost guard is tested.
7. Do not set `verify_jwt=true` on existing functions until all callers have been identified and migrated; that change could break legitimate integrations.

## 11. Verification limits

CONFIRMED:
- Supabase reports the listed functions ACTIVE and provides the listed deployed versions, JWT settings and source hashes.
- The retrieved deployed source snapshots contain the behaviors described above.

NOT VERIFIED:
- Actual runtime reachability or exploitability.
- Secret environment variable values.
- Whether discovery feature switches are enabled.
- Provider account billing, pricing or terms.
- End-to-end user/node request behavior.
- Whether every production caller is represented in repository source.

No functions were deployed or modified. No secrets were read. No SQL migration was applied. No second-base repository or project was accessed.
