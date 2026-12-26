# AIVAULT Benchmark Challenge Protocol v1

Status: DESIGN ONLY — NO CHALLENGE ROUTE OR CHALLENGE TABLE IMPLEMENTED.

## Purpose

The current `compute_node_benchmarks.passed` field is only a stored assertion. A row marked `passed=true` is not, by itself, proof that a node ran an approved benchmark. This protocol defines the minimum server-verifiable correctness challenge needed before benchmark evidence can be treated as verified.

## Trust boundaries

1. A node's reported CPU/GPU model, RAM, VRAM, browser API support, elapsed time, tokens/second, and benchmark result are untrusted input.
2. A challenge response can establish that the submitted output matches a server-issued, one-time challenge. It does not prove that the claimed physical hardware produced it.
3. A self-reported duration is telemetry only. It must not be used as a trusted ranking, capacity guarantee, or eligibility threshold.
4. CPU verification never grants GPU capability. GPU/WebGPU requires a separate fixed GPU challenge and a separate evidence record.
5. Strong hardware identity requires a separate attestation or independent verifier. This phase does not claim to provide it.

## CPU challenge v1

### Issue

- Require a verified owner JWT and the enrolled node credential.
- Generate a cryptographically random 256-bit challenge seed on the server.
- Store the SHA-256 hash of the seed, the node ID, fixed suite ID/version, issue time, expiry, and single-use state.
- Return the raw seed once to the authenticated node. Do not place it in URLs, logs, browser persistent storage, or analytics.
- Challenge lifetime: 2 minutes; one outstanding challenge per node and suite.
- Fixed suite: bounded SHA-256 chain with a constant, versioned iteration count and strict input/output encoding. No caller-selected loop count, code, URL, callback, package, shell command, or WASM module is accepted.

### Execute and submit

- The worker runs the fixed algorithm locally and returns only challenge ID, seed, suite version, and final digest.
- The server validates the seed against the stored hash, recomputes the expected digest using the same fixed suite, and compares digests using a constant-time comparison where available.
- The server atomically consumes the challenge only once. Expired, wrong-node, wrong-suite, malformed, mismatched, or replayed submissions are rejected.
- Only after a successful comparison may the server create a benchmark evidence row with `verification_level='challenge_correctness'`, `passed=true`, suite version, and server timestamp.
- Client elapsed time may be recorded as `self_reported_duration_ms` only; it is not trusted performance evidence.

## GPU challenge

- Separate suite ID/version and separate challenge kind.
- Use a fixed, bounded WebGPU compute shader embedded in the reviewed worker implementation; never accept shader source or arbitrary GPU code from the node.
- Verify deterministic output against a server-computed expected digest.
- If WebGPU is unavailable, return unsupported; do not silently fall back to CPU and label it GPU.
- Correctness verification still does not attest the physical GPU model or prove benchmark timing. Those remain unverified without independent attestation.

## Evidence levels

| Level | Meaning | May authorize dispatch? |
|---|---|---|
| `self_reported` | Node supplied claims/results without challenge verification | No |
| `challenge_correctness` | One-time fixed challenge output matches server recomputation | Only the matching bounded benchmark task class, after consent and freshness checks |
| `hardware_attested` | Hardware identity/result independently attested by a supported trust mechanism | Only according to a separately reviewed policy |

A successful CPU challenge must never authorize GPU, model-inference, audio, video, or arbitrary workloads.

## Atomic persistence requirements

The eventual schema/transaction must:

- Store only a hash of the random challenge seed.
- Bind each challenge to exactly one authenticated node and one fixed suite/version.
- Enforce expiry and single-use consumption under a row lock or atomic compare-and-set.
- Insert benchmark evidence and consume the challenge in the same transaction.
- Reject a challenge whose node, suite, version, seed hash, or expected result does not match.
- Prevent callers from directly inserting or updating verified benchmark evidence.
- Keep RLS enabled and grant no direct table access to anon/authenticated.
- Grant challenge issuance/submission only through the authenticated server-side Edge Function and narrowly scoped database operations.
- Keep raw seeds, node tokens, lease tokens, and authorization headers out of logs.

## Required negative tests

- Missing/invalid/revoked node token.
- Owner JWT does not own the node.
- Challenge belongs to another node.
- Expired challenge.
- Replayed challenge, including two concurrent submissions.
- Altered seed, digest, suite ID, or suite version.
- Unknown suite or caller-selected workload parameters.
- CPU challenge submitted as GPU evidence.
- WebGPU unavailable but caller claims GPU pass.
- Client reports an implausibly fast duration; evidence remains untrusted for performance.
- Failed challenge does not create a passing benchmark row.
- Paid/trial/unknown compute source remains blocked under zero-spend policy.

## Activation gate

Do not set `compute_mesh_nodes.available=true` merely because a heartbeat arrived or a client reported a benchmark pass. A future activation transaction must require:

1. Active owner consent and task-class/resource limits.
2. A fresh, passing challenge-correctness record for the exact task class.
3. A fresh heartbeat and healthy node state.
4. Verified free-cost eligibility for any hosted resource.
5. Explicit server-side policy approval and audit event.

The current Edge Function heartbeat intentionally leaves `available=false`. The current lease RPC's generic `passed=true` check is not yet strong enough to represent this protocol; before any benchmark route is added, it must be changed to require the appropriate verification level and suite version. Until then, no benchmark route should write to `compute_node_benchmarks`, and no node should be activated.

## Status

No benchmark challenge table, challenge route, GPU shader, activation route, or benchmark verification RPC exists in this PR as of this document. This document is a design contract only. No migration was applied and no node was activated.
