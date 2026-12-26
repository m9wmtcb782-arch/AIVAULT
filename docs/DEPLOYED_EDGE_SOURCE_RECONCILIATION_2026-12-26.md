# Deployed Edge Function Source Reconciliation

**Date:** 2026-12-26  
**Scope:** Copy exact deployed source into an isolated Git branch for review. No deployment.  
**Supabase project:** `clcddygkaaqqtsbswgdf`

## Purpose

The deployed Compute Coordinator and AI Gateway source did not match their corresponding `main` branch files. The deployed AI Bridge also had no matching source file at the expected Supabase function path. Redeploying from `main` before reconciliation could therefore discard live-only behavior.

This branch mirrors the exact source returned by the Supabase deployed-function source inspection. It is a source-control reconciliation step only; it does not change the deployed functions.

## Source copied

| Deployed function | Deployed version | Source path copied | Result |
|---|---:|---|---|
| `aivault-compute-coordinator` | 64 | `supabase/functions/aivault-compute-coordinator/index.ts` | Exact deployed source mirror |
| `aivault-compute-coordinator` | 64 | `supabase/functions/aivault-compute-coordinator/gpu-benchmark.ts` | Exact deployed source mirror |
| `aivault-compute-coordinator` | 64 | `supabase/functions/aivault-compute-coordinator/task-access.ts` | Exact deployed source mirror |
| `ai-gateway` | 87 | `supabase/functions/ai-gateway/index.ts` | Exact deployed source mirror |
| `aivault-ai-bridge` | 37 | `supabase/functions/aivault-ai-bridge/index.ts` | Added missing tracked source path |

## Files already matching deployment

The following inspected dependencies were already byte-identical between deployment and `main` and were not changed:
- `supabase/functions/_shared/neural-bus.ts`
- `supabase/functions/aivault-compute-coordinator/tensor-pipeline.ts`
- `supabase/functions/aivault-compute-coordinator/nn-infer-verify.ts`
- `supabase/functions/ai-gateway/origin-edge.ts`
- `supabase/functions/ai-gateway/origin-cpu.mjs`
- `supabase/functions/_shared/paid_gate.ts`

## Validation performed

- The first reconciliation batch of 13 source files and the second batch of 4 source files were fetched again from this branch and compared byte-for-byte with their corresponding deployed source. All 17 exact comparisons passed.
- A basic hard-coded credential pattern scan found no matches in these source files. This is not a complete secret-scanning guarantee.
- Existing workflow file `.github/workflows/install-darkstar-avatar.yml` was not changed.
- No workflow, deployment configuration, environment variable, database migration, RLS policy, function setting, or secret was modified.
- No production Edge Function was redeployed.

## Important limitations

- This does not prove that the deployed function configuration, environment-variable names, secrets, runtime settings, or platform JWT settings are represented in Git.
- The function source returned by the deployment inspector may omit project-level configuration. Verify import maps and all transitive dependencies before any redeployment.
- The source mirror must be reviewed as code, not blindly merged or deployed.
- This branch intentionally does not add authentication changes. Those must be implemented in a separate reviewed patch after caller migration and tests.

## Required next step

Review the reconciled source diff, identify every transitive dependency and invocation path, add automated tests, and only then prepare a separate security patch. Production deployment remains blocked until staging tests and an explicit owner approval.


## Additional deployed callers mirrored for the authentication migration

A second caller audit found that several live functions calling the Gateway or Coordinator had no tracked source at the expected `supabase/functions/<slug>/index.ts` path on `main`. Their exact deployed source was added to this reconciliation branch so future auth migration can be reviewed against the code actually running.

| Deployed function | Version | Files added |
|---|---:|---|
| `aivault-agent-collaboration-chat` | 27 | `index.ts` |
| `aivault-mainland-gateway` | 32 | `index.ts` |
| `technical-dark-star-autonomous-loop` | 35 | `index.ts` |
| `aivault-autonomous-core` | 52 | `index.ts` |
| `aivault-autonomous-executor` | 52 | `index.ts` |
| `aivault-autonomous-runner` | 49 | `index.ts` |
| `technical-dark-star-live-voice-v2` | 45 | `index.ts`, `live-system-instruction.js` |

The following caller was already byte-identical between deployment and `main` and was not changed:
- `technical-dark-star` v72 (`index.ts`, `crossbase.ts`, `deno.json`).

A basic hard-coded credential pattern scan across all eight additional files found no matches. This is not a complete secret-scanning guarantee. The live-voice-v2 source includes a fixed header literal in a Coordinator call; this value is not accepted as proof of authentication and must be replaced as part of the reviewed caller migration.

The added files are source snapshots only. No Edge Function was redeployed, no `verify_jwt` setting changed, and no environment variable or secret was read or changed.


## Further Gateway callers discovered in the second-pass audit

Three more deployed functions call the AI Gateway and were added to the reconciliation branch:

| Deployed function | Version | Files added |
|---|---:|---|
| `aivault-independent-agent-runtime` | 31 | `index.ts` |
| `aivault-agent-evolution` | 26 | `index.ts` |
| `dark-star-reading-report` | 58 | `index.ts`; shared `neural-bus.ts` snapshot |

The reading-report caller makes multiple Gateway requests, including a retry path. All must be tested; migrating only its first request would leave a runtime failure path.

The audit also inspected `dark-star-sandbox`, `technical-dark-star-voice-sdk-relay`, and `technical-dark-star-live-voice`; no direct Gateway or Coordinator endpoint reference was found in the inspected source. This does not rule out indirect calls or dynamic URL construction.

The previous 13-file byte comparison remains valid for the first reconciliation batch. The new files are awaiting their own exact byte comparison. Total caller coverage remains **PARTIAL**, not exhaustive.


## Additional deployed avatar-generation function observed

The reconciliation branch also contains `aivault-ai-avatar-generation` v27 (`verify_jwt=false`). Its source was compared byte-for-byte with the deployed function and matches.

Important current behavior:
- The handler returns `ZERO_SPEND_POLICY_BLOCKED` with HTTP 403 before reaching the internal-auth check or any model call.
- The later code contains an AI Gateway call and image-generation call, but both are unreachable while that early return remains.
- The internal-auth check is therefore not currently exercised by this handler. Do not infer that the function is safe merely because the early return blocks execution.
- No code was changed in this function. Preserve the zero-spend block; do not remove or bypass it as part of this security migration.

## Reconciliation count clarification

- 16 deployed source files are changed/mirrored in this PR.
- Two additional dependencies (`dark-star-reading-report/index.ts` and shared `neural-bus.ts`) were inspected and byte-compared but were already identical to `main`, so they are not PR changes.
- Across the 16 mirrored files and those two already-matching dependencies, 18 byte-for-byte comparisons passed.
- One documentation file records the audit. The PR currently contains 17 changed files total.


## Additional Gateway callers mirrored

The expanded caller audit also found three deployed callers with no tracked source path on `main`. Their exact deployed source has been added to this branch:

| Deployed function | Version | File added |
|---|---:|---|
| `aivault-ai-avatar-generation` | 27 | `index.ts` |
| `aivault-independent-agent-runtime` | 31 | `index.ts` |
| `aivault-agent-evolution` | 26 | `index.ts` |

The following Gateway callers already matched `main` and were not changed:
- `dark-star-ebook-ingest` v171 (the inspected entry point and Gateway-calling modules `yinxu.ts`, `plans.ts`, and `specialstudy.ts`)
- `dark-star-photo-solve` module source

All 16 copied/added source files in this branch were fetched again and compared byte-for-byte with their corresponding deployed source; all exact comparisons passed. The caller inventory is still a first-pass search, not proof that every indirect Gateway invocation has been found.


## Further direct Gateway callers found in the wider function scan

The broader deployed-function scan found three more Gateway-calling functions whose source was not tracked at the corresponding `main` paths. Their deployed source and runtime configuration files were mirrored into this branch:

| Function | Version | Observed caller behavior |
|---|---:|---|
| `cognitive-engine` | 53 | Calls Gateway with the Supabase service-role JWT and API key, but does not send the Gateway internal secret |
| `academic-originality-analyze` | 31 | Validates the end-user Supabase session and document ownership, then adds the Gateway internal header only if the secret environment variable is present |
| `academic-originality-image-ocr` | 31 | Validates the end-user session and document ownership, but passes the Supabase service-role key as `x-aivault-internal`; this is a credential-type mismatch, not proof of valid Gateway internal authentication |

Related `dark-star-ebook-ingest` caller files (`yinxu.ts`, `plans.ts`, `specialstudy.ts`, and nested `dark-star-photo-solve/index.ts`) were checked and are byte-identical to `main`; they are not changed in this PR. They include Gateway calls that rely on a service-role JWT or an optional internal header, so they must be included in the caller migration.

### Security implications

- Do not accept the Supabase service-role JWT as a substitute for a dedicated Gateway internal secret or service identity.
- The OCR function's use of the service-role key in the internal header must be corrected in a separate reviewed patch; do not rotate or change any secret as part of this source snapshot.
- The academic analyze and dark-star photo-solve paths can omit the internal header when their optional secret is unset.
- These user-facing functions already perform user/session and ownership checks. Preserve those checks and pass the authenticated user context through a server-side trusted call; do not expose an internal secret to the browser.
- Gateway enforcement remains blocked until these callers are migrated and staging tests prove the user-facing flows still work.

The wider scan has found additional direct callers, but the full 109-function scan is not yet complete. Treat the caller graph as **PARTIAL**.


## Third-pass Gateway callers: cognitive and academic originality

Three additional deployed Gateway callers were found and mirrored:

| Deployed function | Version | Files mirrored |
|---|---:|---|
| `cognitive-engine` | 53 | `index.ts` |
| `academic-originality-analyze` | 31 | `index.ts`, `deno.json` |
| `academic-originality-image-ocr` | 31 | `index.ts`, `deno.json` |

All five newly mirrored files were fetched from this branch and compared byte-for-byte with deployed source; all five matched.

### Authentication observations requiring migration design

- `cognitive-engine` calls the Gateway with both `Authorization: Bearer SUPABASE_SERVICE_ROLE_KEY` and `apikey: SUPABASE_SERVICE_ROLE_KEY`. It does not send the `x-aivault-internal` header in the inspected request. This is a privileged service credential being used as an internal caller identity; the Gateway's intended replacement contract must be verified before changing either side.
- `academic-originality-analyze` validates the incoming Supabase user token with `auth.getUser(token)`, scopes the document query by that user ID, and conditionally adds `x-aivault-internal` from `AI_GATEWAY_INTERNAL_SECRET` / `GATEWAY_INTERNAL_SECRET`. If neither environment variable is configured, it sends no internal header. Secret presence/configuration was not inspected.
- `academic-originality-image-ocr` validates the incoming user token and scopes the document lookup by user ID, then calls Gateway with `x-aivault-internal` populated from the service-role key variable passed to its helper. This conflates the service-role key with an internal-caller secret unless the deployed Gateway explicitly defines that contract. Verify before migration; do not assume the values are interchangeable.

These callers demonstrate why the Gateway auth change must be staged with every caller and secret mapping. Do not expose, rotate, print, or copy any environment secret during this review.


## Compute Coordinator caller additions

The wider source scan found `dark-star-compute` v32 calling the Compute Coordinator through a configurable URL. It adds the internal header and Bearer credential only when `COMPUTE_COORDINATOR_SECRET` is configured; otherwise it sends no internal credential. This is another caller that must be migrated before the Coordinator enforces authentication.

The scan also found `dark-star-learning-execution-v2` v31 calling `ai-gateway` through a helper that supplies only the Supabase service-role JWT and API key, not the dedicated Gateway internal secret. It is therefore another caller that currently depends on the Gateway's missing-secret fail-open behavior.

Both deployed function sources were added to this reconciliation branch and compared byte-for-byte with the deployed sources. No function was redeployed.


## Fourth-pass confirmation: exact Gateway gate and public GET behavior

The deployed AI Gateway v87 request dispatcher was inspected directly.

- checkInternalAuth() reads AI_GATEWAY_INTERNAL_SECRET, falling back to GATEWAY_INTERNAL_SECRET.
- If neither is configured, it returns true and permits the POST request to continue. This is a confirmed fail-open code path; whether the secret is configured in the production environment remains NOT VERIFIED.
- If a secret is configured, the function accepts either x-aivault-internal or Authorization: Bearer <same secret>. It does not treat an arbitrary Supabase service-role JWT as valid unless that exact value is also configured as the Gateway internal secret.
- GET requests are handled before the POST authorization gate. The GET response includes service/version, endpoint descriptions, capabilities, provider-pool summary, model defaults, and memory configuration indicators. This is broader than a minimal public liveness response and should be reduced in a separately tested patch.
- OPTIONS is a CORS preflight response; it does not run the model execution path.

No request was sent to test exploitability, no environment secret value was read, and no deployed function was changed.


## Additional Gateway callers: Dawn Light Vision and AIVAULT Causality

The deployed-function scan found two further direct Gateway callers:

| Function | Version | JWT setting | Observed behavior |
|---|---:|---:|---|
| `dawn-light-vision` | 27 | `verify_jwt=true` | Forwards the incoming user Authorization and API-key headers to Gateway; no internal secret is added. The deployed source differed from `main` and is now mirrored exactly in this branch. |
| `aivault-causality` | 27 | `verify_jwt=false` | Performs its own session handling, then calls Gateway with only JSON content-type; no dedicated internal secret or user Authorization is forwarded. Its deployed source was not tracked on `main` and has been added. |

These are separate migration cases: Dawn Light Vision has platform JWT verification enabled and forwards the caller token; AIVAULT Causality uses custom session handling. Neither currently proves compatibility with a Gateway internal-secret-only POST gate. Preserve their existing user/session authorization and migrate them to a server-side trusted Gateway handoff.


## Refined Gateway caller authentication details

Additional line-level inspection clarifies several previously summarized caller paths:

| Caller | Gateway request credential actually sent |
|---|---|
| `aivault-autonomous-executor` | Only JSON content-type; no Authorization or internal-secret header |
| `aivault-autonomous-runner` | Only JSON content-type; no Authorization or internal-secret header |
| `aivault-agent-evolution` | Uses the incoming Authorization header if present, otherwise falls back to the Supabase service-role JWT; no dedicated internal-secret header |
| `aivault-independent-agent-runtime` | Prefers its optional server-side Gateway secret; otherwise forwards incoming `x-aivault-internal` or Authorization header |
| `technical-dark-star-autonomous-loop` | Uses optional Gateway secret as Bearer Authorization; sends no Gateway credential if the secret is absent |
| `aivault-agent-collaboration-chat` | Adds optional `x-aivault-internal`; sends no internal credential if the secret is absent |
| `technical-dark-star` | Adds optional internal header and Bearer credential from one of its server-side secret variables; sends neither if none is configured |
| `aivault-mainland-gateway` | Forwards incoming request headers; it must not receive the internal secret from a browser |
| `cognitive-engine` | Sends Supabase service-role JWT and API key only |
| `dark-star-learning-execution-v2` | Sends Supabase service-role JWT and API key only |
| `dark-star-ebook-ingest` | Some paths send service-role JWT/API key only; other paths optionally send the internal secret |
| `academic-originality-analyze` | Adds optional internal secret after checking the caller's user session and document ownership |
| `academic-originality-image-ocr` | Sends service-role key as internal header (wrong credential type) after checking user session and document ownership |
| `dawn-light-vision` | Forwards the user's JWT and API key; does not add an internal secret |
| `aivault-causality` | Sends no Authorization or internal-secret header in the inspected Gateway call |

This means several current Gateway integrations are not compatible with a mandatory internal-secret-only gate. The migration must create distinct paths for (a) authenticated end users, (b) trusted server-to-server agent calls, and (c) Compute Mesh node credentials. A shared service-role JWT must not be treated as a dedicated internal identity.


## Independent PR file-count and source spot-check (2026-12-26)

The current PR #488 file list was re-counted directly from the GitHub pull-request API after the earlier count notes above were written:

- **26 changed files total**
- **25 function source/config files** under `supabase/functions/`
- Of those 25: **20 added** and **5 modified**
- **1 documentation file** added
- No GitHub Actions workflow file is changed in this PR.

Therefore the earlier statements that the PR contained 17 changed files / 16 copied source files are historical intermediate counts and are superseded by the current 26-file inventory above.

An independent byte-for-byte comparison was repeated against the currently deployed Edge Function source for this subset; all matched exactly:

- `ai-gateway/index.ts` (v87)
- `aivault-compute-coordinator/index.ts` (v64)
- `aivault-compute-coordinator/gpu-benchmark.ts` (v64)
- `aivault-compute-coordinator/task-access.ts` (v64)
- `aivault-ai-bridge/index.ts` (v37)
- `dark-star-compute/index.ts` (v32)
- `dawn-light-vision/index.ts` (v27)
- `dark-star-learning-execution-v2/index.ts` (v31)
- `technical-dark-star-autonomous-loop/index.ts` (v35)
- `technical-dark-star-live-voice-v2/index.ts` (v45)
- `technical-dark-star-live-voice-v2/live-system-instruction.js` (v45)

This is an independently verified subset of 11 files, not a claim that all 25 current function source/config files were re-compared in this review. Earlier byte-comparison claims for other files remain documented as prior validation, not repeated in this pass.

The five modified tracked files are source reconciliation diffs against `main`, not newly authored runtime changes: the deployed versions were fetched and the modified file contents matched deployment in the comparisons above (AI Gateway, three Coordinator files, and Dawn Light Vision). In particular, the removal of the `neural-bus.ts` import from the tracked Dawn Light Vision file mirrors the deployed v27 source; it is not a new deployment instruction.

**Merge gate remains:** review all 25 source/config files and their transitive imports, keep this PR unmerged until review is complete, and do not deploy from it without a separate explicit release approval. No production code or database was changed by this review.


## Zero-spend guard behavior confirmed in deployed AI Gateway v87

A source-level check of deployed `ai-gateway` v87 found three references to `zeroCostProviderAllowed`:

- Magic Hour is blocked with `ZERO_SPEND_POLICY_BLOCKED` unless `magic_hour` is explicitly present in `AIVAULT_ZERO_COST_PROVIDER_ALLOWLIST`.
- The general provider order is filtered to explicitly allowlisted providers.
- If the resulting provider order is empty, the Gateway returns HTTP 403 with `inference_executed:false` before external model inference.

The allowlist environment configuration was not read. Whether any provider is currently enabled by this setting is **NOT VERIFIED**. This guard is already present in deployed v87 and is not new behavior introduced by this source-reconciliation PR. Do not add providers to the allowlist unless their current zero-cost terms and quota conditions have been independently verified. No model/provider call was made in this review.


## Complete changed-file source comparison — 25/25 exact (2026-12-26)

The full current PR #488 function-source/config file list was compared against the corresponding currently deployed Supabase Edge Function source. All **25/25** changed files matched byte-for-byte after normalizing CRLF/LF line endings:

- 23 source files (TypeScript/JavaScript)
- 2 `deno.json` files

This includes every changed file under `supabase/functions/`, including all 5 files previously modified relative to `main` and all 20 added files. The 25/25 result supersedes the earlier 11-file spot-check as the current comparison coverage.

The result establishes that the PR's changed function files are source mirrors of the deployed versions, not newly authored runtime behavior. It does **not** establish that all transitive imports, project configuration, environment variables, secrets, JWT settings, database dependencies, or every indirect caller have been fully reviewed. The wider 109-function caller inventory remains partial.

**Decision:** PR #488 may be considered a source-reconciliation candidate for code review, but remains unmerged and undeployed pending review of all transitive imports, tests, and the separate security/release plan. No production function, database object, secret, RLS policy, or deployment setting was changed during this comparison.


## Relative-import dependency closure review

A static scan of the 23 source files in the current PR found these relative imports:

- AI Gateway: `./origin-edge.ts`, `../_shared/paid_gate.ts`; origin-edge further imports `./origin-cpu.mjs`.
- Compute Coordinator: `../_shared/neural-bus.ts`, `./tensor-pipeline.ts`, `./gpu-benchmark.ts`, `./task-access.ts`, `./nn-infer-verify.ts`.
- Live Voice v2: `./live-system-instruction.js`.

All nine referenced relative dependency paths exist in the reconciliation branch. The following dependencies were previously confirmed byte-identical between deployed source and `main`: AI Gateway `origin-edge.ts`, `origin-cpu.mjs`, shared `paid_gate.ts`, shared `neural-bus.ts`, Coordinator `tensor-pipeline.ts`, and `nn-infer-verify.ts`. The remaining relative imports (`gpu-benchmark.ts`, `task-access.ts`, and `live-system-instruction.js`) are part of the 25/25 changed-file comparison and matched deployed source exactly.

This closes the **static relative-import path existence check** for the PR's changed function files. It does not cover computed/dynamic imports, remote URL imports, npm/jsr resolution at deployment time, Deno permissions, environment configuration, or runtime integration behavior. Those remain separate validation items; no function was deployed or executed.


## Avatar installer workflow regression observation

The source-reconciliation branch push triggered existing workflow run `51868994701` (job `160361341446`). It completed successfully. The installer log explicitly reported:

```
avatar (orb version) already installed
```

The script exited before modifying `technical-dark-star.html`; the branch HEAD remained `d1664028decb740e1edb8922723aed9c21560c01`, with no workflow-generated commit. This confirms that the current PR #488 push caused a harmless no-op for this already-installed avatar state. It does **not** prove the workflow is harmless for every future branch/content state; the workflow still has `contents: write` and may commit to the triggering branch when its installer changes the HTML.

No workflow file was changed by PR #488. The PR #487 docs/workflow path-ignore change is still separate and unmerged; until it is merged, docs-only pushes on branches based on main may still trigger this installer.


## Follow-up workflow and unchanged dependency verification

- The six unchanged relative dependency files (`origin-edge.ts`, `origin-cpu.mjs`, `paid_gate.ts`, `neural-bus.ts`, `tensor-pipeline.ts`, `nn-infer-verify.ts`) were fetched from both `main` and the reconciliation branch; all six were byte-identical between those refs.
- Two pushes to this PR branch triggered `Install Dark Star Digital Human` (runs `51868994701` and `51869077872`). Both completed successfully. Both logs state `avatar (orb version) already installed`; the commit step detected no staged diff and exited without creating a commit. No avatar file was changed by these runs.
- The installer is therefore idempotent for this branch state, but it still runs on broad branch pushes. PR #487's workflow path-ignore change and PR #489's main-only deployment guards are both still draft/unmerged. Do not treat either guard as active.
