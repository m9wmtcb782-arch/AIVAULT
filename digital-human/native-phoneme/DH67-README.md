# DH-67 — Local full-recording chunked inference

DH-67 connects the existing local DH-47 CPU bidirectional-GRU inference path to DH-66's overlap chunk planner and candidate merger.

## Pipeline

1. Read the selected local File/Blob and independently calculate SHA-256 over its original bytes.
2. Decode once with Web Audio and downmix one or two channels to mono Float32 PCM.
3. Enforce source-file, decoded-duration, PCM-sample, frame-count and estimated CPU multiply-accumulate budgets.
4. Plan overlapping windows with DH-66 (20 seconds maximum per chunk by default).
5. For each chunk, calculate a SHA-256 over the decoded Float32 mono PCM bytes, run the existing DH-42 acoustic feature extractor, then run the existing DH-47/DH-46 CPU model.
6. Convert frame predictions to DH-63 candidate segments and merge chunk seams through DH-66.
7. Return a full-recording candidate timeline with source and per-chunk provenance.

## API

\`\`\`js
const result = await inferDH67ChunkedAudioFile(model, file, {
  audioContextFactory: () => new AudioContext(),
  chunkDurationMs: 20_000,
  overlapMs: 400,
  abstainThreshold: 0.55,
  minConfidence: 0.65,
  minSegmentFrames: 2,
  onProgress(event) {
    // stage, completedChunks, totalChunks, completedFrames
  }
});
\`\`\`

The caller supplies an existing DH-46-compatible model trained by DH-47 and a local File/Blob. The model is not downloaded or bundled by DH-67.

## Guardrails

- CPU only; no network inference, upload, persistence, database, paid API or GPU.
- Default limits: 32 MiB source file, 10 minutes decoded duration, 12 million mono PCM samples, 60,000 frames and 500 million estimated inference MACs.
- AudioContext is closed in a finally block, including failure paths.
- Original source SHA-256 covers the selected file bytes. Per-chunk SHA-256 covers each decoded Float32 mono PCM chunk.
- All outputs remain candidatePhone/candidateTone, status=candidate and reviewRequired=true.
- No phone/tone/aligned/approved fields are emitted for direct use as DH-55 reviewed input.
- The existing DH-62 rights/evidence gate and separate human review of DH-63 phone/time candidates remain mandatory.

## Verification boundary

Synthetic model and synthetic AudioContext fixtures test the local orchestration and safety gates. This does not establish recognition accuracy. No real Mandarin singing, long-form real recording, iPhone Safari memory/performance, or perceptual lip-sync validation is claimed. Bidirectional inference is chunk-local and uses future frames; it is not zero-latency streaming.
