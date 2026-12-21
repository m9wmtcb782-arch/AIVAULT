# DH-67 — local long-audio chunk inference

DH-67 connects the existing DH-52 local audio inference, DH-63 frame-to-phone candidate segmenter, and DH-66 overlap planner/merger into one bounded browser-side pipeline.

## API

\`\`\`js
const result = await inferDH67LongAudioFile(model, audioFile, {
  onProgress: event => renderProgress(event)
});
\`\`\`

The caller supplies the already-loaded AIVAULT DH-46/DH-47 model. DH-67 does not download or train a model.

## Processing sequence

1. Read and SHA-256 hash the original local file.
2. Decode it locally with Web Audio.
3. Validate duration, sample rate, channel count and decoded-memory budget.
4. Plan overlapping chunks of at most 20 seconds.
5. Downmix each chunk to mono PCM16 WAV in memory.
6. Invoke DH-52 sequentially for each chunk.
7. Convert DH-52 frame predictions to DH-63 review-only phone candidates.
8. Preserve unknown/abstained segments separately.
9. Merge known candidates across overlap seams with DH-66; conflicting labels remain flagged for human review.

## Bounds

- Original file: 64 MiB by default (caller may set a bounded value up to 128 MiB).
- Recording duration: at most 10 minutes.
- Sample rate: 8–96 kHz.
- Channels: mono or stereo.
- Decoded PCM: at most 30 million channel-samples.
- Chunk duration: at most 20 seconds.
- Default overlap: 400 ms.
- At most 32 chunks.
- Inference is sequential, not parallel, to limit transient memory.

## Privacy and review guarantees

- Original audio and generated WAV chunks stay in browser memory.
- No upload, backend, Supabase or persistence.
- Original file SHA-256 and each generated WAV chunk SHA-256 are returned as provenance.
- Unknown phone regions are not assigned invented labels.
- All known phone/tone outputs remain candidates requiring human review.
- No transcript, forced alignment, automatic approval, facial deformation or rendered lip-sync is produced.

## NOT VERIFIED / REQUIRES TEST

- Node tests use synthetic AudioBuffer and injected inference fixtures.
- Actual DH-47 trained weights have not been run through this complete long-audio path.
- Real Mandarin speech/singing, full-song recognition quality, chunk-seam accuracy and iPhone Safari memory/performance remain unverified.
- Browser codec support depends on the source format and device.
- Decoding the original file happens before chunk inference; the decoded-sample cap is a hard guard, but low-memory mobile devices still require real-device testing.
