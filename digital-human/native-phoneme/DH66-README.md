# DH-66 — bounded overlap chunk planner and candidate merger

DH-66 is the chunk orchestration core for long-form local DH-52 inference. It splits a long recording into overlapping windows that remain within DH-63's 20-second / 3,000-frame limit, assigns each overlap seam to one deterministic core window, and merges the resulting DH-63 candidate segments into a full-recording timeline.

## Current scope

DH-66 remains the **pure chunk plan and candidate merge core**. DH-67 composes it with local audio decoding, bounded WAV chunk creation, sequential DH-52 inference, DH-63 candidate segmentation and a browser-local workbench.

## API

```js
const plan = planDH66Chunks({
  durationMs: 45_000,
  chunkDurationMs: 20_000,
  overlapMs: 400
});

const merged = mergeDH66ChunkCandidates({
  chunkPlan: plan,
  sourceAudioSha256: fullRecordingSha256,
  chunkResults: [
    { chunkIndex: 0, sourceAudioSha256: chunk0Sha256, durationMs: 20_000, segments: dh63Chunk0.segments },
    { chunkIndex: 1, sourceAudioSha256: chunk1Sha256, durationMs: 20_000, segments: dh63Chunk1.segments },
    { chunkIndex: 2, sourceAudioSha256: chunk2Sha256, durationMs: 5_800, segments: dh63Chunk2.segments }
  ]
});
```

## Guarantees

- Each chunk is at most 20 seconds, compatible with the current DH-63 bound.
- Default overlap is 400 ms. Core ownership boundaries are placed at the midpoint of the overlap so each segment center belongs to at most one chunk.
- A final chunk shorter than 500 ms is extended backward while staying within the chunk-duration cap.
- Total source duration is capped at 10 minutes and the plan at 32 chunks.
- Per-chunk SHA-256 and duration metadata are required and retained for audit.
- Same phone/tone candidates from different chunks can be merged across a seam.
- Conflicting phone/tone candidates overlapping a seam are retained and marked `chunk_boundary_conflict`; later same-phone merges cannot erase that conflict state.
- Low-confidence and model-abstained states remain distinct through same-label seam merges.
- Every output remains `status: "candidate"` and `reviewRequired: true`.
- Unresolved DH-63 frames remain `candidatePhone: null` / `candidateTone: null` with `unknown_candidate`; no label is fabricated or silently discarded.
- Output uses `candidatePhone` / `candidateTone`; it never emits `phone`, `tone`, `aligned`, or approved status.
- Full-recording SHA-256 is retained separately from each chunk SHA-256.

## Verification boundaries

- DH-66 unit tests cover chunk planning, candidate merging, unknown phones, low-confidence/model-abstained state retention and seam conflicts.
- DH-67 adds browser AudioBuffer decode, mono PCM16 WAV chunk encoding and sequential DH-52 inference.
- Synthetic fixtures validate integration mechanics only; they do not establish model accuracy.
- Real Mandarin singing, long-form model accuracy, chunk-boundary quality, iPhone Safari and perceptual lip-sync remain REQUIRES TEST.

CPU-only. No paid APIs, network inference, GPU, upload, Supabase or backend persistence.
