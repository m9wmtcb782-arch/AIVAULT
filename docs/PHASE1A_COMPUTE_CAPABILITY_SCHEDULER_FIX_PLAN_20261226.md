# Compute capability and scheduler correction plan — 2026-12-26

## Evidence reviewed

Read-only `pg_get_functiondef` inspection of the deployed definitions in first-base Supabase:

- `public.darkstar_normalize_compute_capability(text,jsonb,jsonb,jsonb,numeric)`
- `public.darkstar_rank_compute_nodes(jsonb)`

No function was invoked with mutation side effects; no SQL definition was changed.

## Confirmed defect A — normalizer feeds its own output back into platform detection

The current normalizer builds its search string from:

- raw `p_platform`
- `p_gpu`
- the entire `p_capability::text`
- `p_accelerator`

It does not exclude the nested `p_capability.aivault_compute_capability` object. The platform case then treats any occurrence of `apple` as `apple_silicon`. The accelerator inference also scans the same combined string.

Consequences:
- A previous normalized output can affect the next normalization pass.
- An Android or Linux browser whose previous normalized metadata says `apple_silicon` can be misclassified again.
- Nested historical labels can also produce false accelerator claims.

**Target correction:** build the classifier input from raw, explicitly selected fields only. Never use the previous normalized output as evidence. Keep device/OS family, runtime availability, physical accelerator evidence, memory, and workload benchmark results as separate fields with provenance.

## Confirmed defect B — rank function returns ineligible nodes

The current rank function's candidate CTE filters only:
- `available = true`
- status in `READY`, `AVAILABLE`, `IDLE`, `ONLINE`

It adds a 10-point bonus for `last_seen` within two minutes, but does not require a fresh heartbeat for admission. It also calculates memory score and `memory_ok` as a score/reason only; it does not filter out nodes with NULL or insufficient memory.

Therefore:
- stale READY rows can appear in the result;
- a node with NULL memory can appear even when the task profile requires memory;
- consumers must not treat rank output as an eligibility guarantee.

**Target correction:** separate hard eligibility from ranking. A candidate must pass:
1. authenticated node identity and active credential (handled at the service boundary, not by this SQL score function);
2. `available=true` and an allowed state;
3. non-null heartbeat within a documented freshness TTL, with future/malformed timestamp rejection;
4. every hard task requirement, including memory known and >= minimum when a minimum is requested;
5. required runtime/accelerator evidence at the confidence level required by the workload.

Only after eligibility filtering should scoring sort candidates. If no candidate passes, return an empty set / explicit no-capacity result, never downgrade a hard requirement into a low score.

## Proposed test matrix before any production change

### Normalizer fixtures
- iPhone/iOS raw user-agent → `apple_mobile`, never `apple_silicon`.
- macOS Apple Silicon raw evidence → `apple_silicon`.
- Android WebView → `android` (or a clearly documented Android family value).
- Linux/Xiaomi browser → `linux` (device vendor may be separate metadata).
- Windows/NVIDIA raw evidence → `windows` plus separately evidenced NVIDIA accelerator.
- AMD/ROCm raw evidence → AMD platform/accelerator only when raw runtime evidence supports it.
- Unknown user-agent → `unknown`.
- Poisoned prior nested `aivault_compute_capability.platform_family='apple_silicon'` with Android raw platform → result must remain Android.
- Poisoned prior nested `accelerators=['metal_mlx']` with no raw Metal/MLX evidence → must not retain that accelerator.

### Scheduler fixtures
- Fresh heartbeat and all hard requirements met → eligible.
- Heartbeat older than TTL → excluded.
- NULL heartbeat → excluded.
- Future heartbeat beyond allowed clock skew → excluded.
- Exactly at TTL and just beyond TTL → deterministic boundary behavior.
- `memory_gb=NULL` with positive `min_memory_gb` → excluded.
- Insufficient memory → excluded.
- Missing required runtime/accelerator evidence → excluded.
- Stale READY/available=true → excluded.
- Valid node with lower score than another valid node → ranked lower, not excluded.

### Compatibility and release gates
- Find every SQL/Edge Function/browser consumer of both functions; GitHub code search is unavailable for this repository, so static zero-result searches are not evidence of no callers.
- Preserve the existing return shape or version the contract after consumer mapping.
- Test the proposed SQL in a disposable/staging database or transaction-safe fixture harness before production.
- Compare old/new results for existing node/task fixtures and document expected empty-pool behavior.
- Add scheduler-side freshness checks too; a corrected ranking function alone does not fix Coordinator v64 `task.request` if that handler independently selects stale rows.
- Keep auth and liveness separate: fresh heartbeat is not authentication.
- Do not bulk-change historical node status, delete assignment history, or auto-requeue the stale assignment.

## Status and non-actions

- **CONFIRMED:** both SQL function definitions contain the behaviors described above.
- **NOT VERIFIED:** all production consumers of the ranking/normalizer functions; whether the rank function is invoked by a deployed production path.
- **REQUIRES TEST:** corrected classifier fixtures, hard eligibility, boundary conditions, consumer compatibility, and no-capacity handling.
- **BLOCKED:** production SQL/function replacement until caller inventory, staging proof, reversible migration and rollback review are complete.

No production function, node, task, assignment, RLS policy, credential, secret, Edge Function, or deployment was changed.
