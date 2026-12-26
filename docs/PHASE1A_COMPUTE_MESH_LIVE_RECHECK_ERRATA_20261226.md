# Compute Mesh live recheck errata — 2026-12-26

## Scope

Read-only recheck of the first-base Supabase project `clcddygkaaqqtsbswgdf` on 2026-12-26. This note supersedes conflicting assignment-count and orphan-assignment statements in earlier drafts of Sections 55/22. It does not alter production data.

## Confirmed current database counts

A fresh aggregate over `public.compute_mesh_assignments` left-joined to `public.compute_mesh_tasks` returned:

- Total assignments: **44**
- `COMPLETED`: **43**
- `ASSIGNED`: **1**
- Assignments without a matching task row: **0**

A grouped query by node and status returned 44 rows in total, distributed across nine nodes. The prior draft statements of 46 assignments / 45 completed / 1 assigned and two orphan assignment rows are not supported by this recheck and must not be relied upon.

The only non-completed assignment is:
- Node: `GPU-NODE-FC68AFF7`
- Assignment: `d11823fe-e0ff-417c-8e84-bc79612c49e9`
- Task: `auto-gpu-proof-GPU-NODE-FC68AFF7-1792140024277`
- Assignment status: `ASSIGNED`
- Progress: `0.00`
- Assignment created/updated: `2026-10-16 10:40:23.481679+00`
- Joined task type/status: `gpu-u32-mix` / `QUEUED`

This is a stale pending assignment/task pair, not an orphan assignment. Preserve both records pending a separate lifecycle/requeue analysis; no cleanup was performed.

## Node inventory cross-check

The fresh node-row query returned 11 unique node IDs (the duplicate-node-ID query returned no rows):
- 10 browser GPU claims: 8 WebGPU and 2 WebGL2.
- 1 Linux x86_64 CPU-only worker record, metadata reports 8 CPU cores.
- All 11 stored rows still say `READY` and `available=true`.
- Newest `last_seen`: `2026-11-22 23:16:13.898+00`.
- All 11 are stale relative to the 2026-12-26 audit date.
- `memory_gb` is NULL on all rows; browser accelerator JSON does not establish dedicated GPU hardware or VRAM.
- Two browser user-agent records conflict with the normalized `apple_silicon` family label: one Linux/Xiaomi browser and one Android tablet/WebView. Treat normalized platform family as unreliable until the classifier is corrected and fixture-tested.

## Corrections to prior draft text

Replace these prior claims wherever repeated:
- “46 assignment rows / 45 completed / 1 assigned” → “44 assignment rows / 43 completed / 1 assigned”.
- “Two assignment rows have no matching task row” → “0 assignment rows without a matching task row”.
- “Two orphan assignment rows” → “One stale ASSIGNED assignment paired with a QUEUED task; not orphaned”.

The historical assignment records remain unchanged. No status, node, task, assignment, SQL function, RLS policy, credential, Edge Function, or deployment was changed.

## Operational decision

All 11 nodes remain **STALE / REQUIRES REVALIDATION**. Do not use stored `READY` or `available=true` as current capacity. The one stale assignment is not to be force-requeued or deleted until its task lifecycle and caller compatibility are reviewed. No node is admitted to trusted production scheduling based on this inventory alone.
