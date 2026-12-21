# DH-67 — Browser-local long-form audio inference

DH-67 connects DH-52 frame-level CPU inference and DH-63 candidate segmentation to DH-66 overlap chunk planning and candidate merging.

## Pipeline
1. Require a caller-supplied DH-46/DH-47 in-memory model, local audio Blob/File, and explicit rights/consent declaration.
2. Hash the exact original file bytes with WebCrypto SHA-256.
3. Decode the original file locally with Web Audio; accept 1–2 channels and 8–192 kHz, with a maximum duration of 10 minutes and a bounded decoded sample allocation.
4. Split into overlapping chunks using DH-66 (default 20 seconds, 400 ms overlap).
5. Arithmetic-mean downmix each chunk to mono and encode an in-memory PCM signed 16-bit little-endian WAV at the original sample rate. No resampling.
6. Hash each exact WAV chunk, run DH-52 sequentially, verify the inference hash, and group frames with DH-63.
7. Merge only reviewable candidate segments with DH-66. Conflicting seam predictions remain flagged. DH-63 preserves a model argmax on an abstained frame as a model_abstained candidate for review; frames with no label remain unknown_candidate.

## API

Call inferDH67LongAudioCandidates(model, file, options).

Required options.audioRights:
- sourceType: original_recording, explicit_consent, public_domain, or licensed
- evidenceRef: caller-supplied evidence reference
- usageScope: must explicitly include inference or evaluation
- rightsConfirmed: true
- consentConfirmed: true

Optional injections: cryptoProvider, sourceAudioContextFactory, inferenceAudioContextFactory (or shared audioContextFactory), signal, onProgress, chunkDurationMs, overlapMs, maxChunks, abstainThreshold, and dh63Options.

## Guarantees and limits
- Source audio and generated WAV chunks remain in browser memory only; no upload or persistence.
- Chunks are processed sequentially; no full-song PCM copy is created. One mono chunk buffer and one WAV chunk are materialized at a time.
- Full-source and exact per-chunk SHA-256 hashes are retained in the result.
- Outputs use only candidatePhone / candidateTone, remain status=candidate and reviewRequired=true, and never become aligned or approved.
- Supports cancellation between chunks.
- No transcript decoding, ASR, forced alignment, automatic lyric transcription, source separation, model training or face animation is performed here.
- The DH-47 model format does not record its training sample rate. Although the original sample rate is preserved, compatibility with the model's training rate is NOT VERIFIED.
- Model accuracy on real speech/singing, accompaniment, Mandarin tone, chunk-boundary quality, iPhone Safari codec/memory/performance, and perceptual lip-sync remain REQUIRES TEST.
- A caller-supplied model with trainedWeightsVerified=false remains unverified; synthetic test fixtures are not evidence of recognition quality.

CPU-only. No paid APIs, network inference, GPU, upload, Supabase, backend persistence, agent-role changes, deployment workflow changes or second-base changes.
