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
