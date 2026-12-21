# DH-50 — Browser-Local Verified Audio Ingestion

## Scope
DH-50 accepts local File/Blob audio, independently computes SHA-256 over the original file bytes, verifies the value against the DH-39 manifest, decodes with the browser Web Audio API, validates decoded sample rate/duration/channel count, downmixes to mono PCM, and passes verified PCM into DH-49 and DH-47.

## API
`trainDH50FromAudioFiles(manifest, audioFilesBySampleId, options)`

`audioFilesBySampleId[sampleId]` must be a browser `File` or `Blob` whose original bytes match `manifest.samples[].audio.sha256`.

## Processing
- Validates the complete DH-39 manifest before reading audio.
- Decodes only approved annotations with explicit consent and a `training` usage scope.
- Enforces a 32 MiB source-file cap and 20-second sample duration cap.
- Computes SHA-256 from the original file bytes with WebCrypto and rejects mismatch.
- Uses AudioContext/WebKitAudioContext decodeAudioData; validates decoded sample rate, duration, and channel count against manifest metadata.
- Downmixes one or two channels to mono without uploading audio.
- Invokes DH-49 for 46D CPU feature extraction and DH-47 in-memory training.

## Important behavior
- Browser decoding that changes the manifest sample rate or channel count is rejected; DH-50 does not silently resample or reinterpret metadata.
- The browser may not support every audio container/codec on every device. Unsupported decode is a hard failure, not a successful test.
- Source file SHA-256 is independently computed from original bytes; this closes DH-49's caller-supplied PCM provenance attestation gap for this ingestion path.
- Decoded PCM is not independently re-hashed (it is derived from the verified file bytes by the browser decoder).

## Limits
- CPU acoustic descriptors and the small GRU remain a research baseline, not production ASR or singing recognition.
- No upload, persistence, network, CUDA, paid API, Supabase changes, or deployment.
- Real audio corpus, singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, iPhone Safari codec support, memory, and performance remain REQUIRES TEST.

## Test
`node --test digital-human/native-phoneme/dh50-browser-audio-ingest.test.mjs`


## Mainline hardening
- Accepts at most 128 manifest samples, 128 MiB total source files, and 12,000,000 decoded mono PCM samples.
- Decoded samples outside normalized float range [-1, 1] are rejected.
- Training scope uses token-boundary matching; original source-file SHA-256 is independently recomputed before decoding.