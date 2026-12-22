# DH-80 — Local PCM to CTC corpus compiler

## Purpose
Builds DH-78-ready CTC training samples directly from the existing DH-39 corpus manifest and local PCM using the same DH-42/DH-49/DH-45 46D feature pipeline. It is the bridge between human-reviewed annotations and the AIVAULT-owned CTC trainer.

## Data gates
- DH-39 manifest must validate.
- Annotation must be approved with reviewer metadata.
- Consent must be explicitly confirmed and usage scope must contain the standalone token `training`.
- At least three distinct pseudonymous speakers and three accepted recordings are required.
- Only phoneme annotation units are accepted; syllable, word, breath, sustain, vibrato, and melisma labels are not silently treated as phones.
- Local PCM must match the manifest sample SHA attestation, be mono Float32/Float64 at 16 kHz, normalized to [-1, 1], and within duration/size limits.

## Feature pipeline
Reuses DH-42 CPU analysis and the exact DH-49/DH-45 feature vector: 40 Mel bins + log RMS + normalized spectral centroid + spectral flux + voicing + normalized F0 + F0 confidence (46 dimensions), 25 ms frame, 10 ms hop, 512 FFT, 65–800 Hz F0 band, and 40–8000 Hz Mel range.

## API
- `compileDh80CtcSamples(manifest, pcmBySampleId)` compiles in-memory training records.
- `trainDh80CtcFromManifest(manifest, pcmBySampleId, options)` invokes DH-78 CPU CTC training.

Each PCM map entry is `{ pcm: Float32Array|Float64Array, sampleRate: 16000, sourceAudioSha256 }`.

## Privacy and integrity
No audio upload, network, persistence, paid service, or Supabase write. Raw PCM is not included in returned samples. SHA-256 is caller-attested against the manifest and is not independently recomputed from original compressed bytes.

## Limits
This is not automatic lyric recognition or forced alignment. Human-reviewed phone sequences are still required. A real approved corpus is needed before measuring singing accuracy; accompaniment separation and iPhone Safari validation remain REQUIRES TEST. The DH-78 trainer performs deterministic speaker-disjoint splitting.

## Recording-domain gate
Only `recording.mode === "singing"` is accepted by default. `speech` is always excluded from this singing CTC corpus. `mixed` recordings are excluded unless the caller explicitly passes `{ includeMixed: true }` to `compileDh80CtcSamples` or `trainDh80CtcFromManifest`. The accepted recording modes are reported in the summary and provenance.

## Independent source-byte verification (added in this PR revision)
- `verifyDh80SourceAudioBytes(manifest, sourceAudioBytesBySampleId, options)` uses Web Crypto SHA-256 over the original compressed audio bytes, compares the computed digest with each manifest digest, and rejects exact duplicate byte streams across sample IDs.
- `compileDh80CtcSamplesWithVerifiedAudio(manifest, pcmBySampleId, sourceAudioBytesBySampleId, options)` is the strict wrapper: it verifies source bytes first, then compiles the local PCM records using the independently computed digest rather than the caller's hash string.
- Default limits are 32 MiB per source file and 256 MiB total. Raw source bytes are not returned, uploaded, or persisted.
- Node tests inject `node:crypto` Web Crypto; browser use relies on native `globalThis.crypto.subtle`.

**Important boundary:** independent hashing proves that the supplied original byte stream matches its manifest digest and detects byte-identical duplicate recordings. It does **not** independently prove that the separately supplied PCM was decoded from those exact bytes. That binding remains `NOT_INDEPENDENTLY_VERIFIED`; a later browser decode adapter must own the decode step from the hashed bytes if stronger source-to-PCM provenance is required.

## Strict verified training path
- `trainDh80CtcFromVerifiedAudio(manifest, pcmBySampleId, sourceAudioBytesBySampleId, options)` performs original-byte SHA-256 verification, duplicate-content rejection, local feature compilation, and then DH-78 readiness-gated training.
- The default DH-78 policy requires at least 2 speakers and 2 recordings per speaker in each split. With the current split ratios, at least 14 distinct speakers and 28 recordings are required. Smaller smoke fixtures must explicitly relax the policy and remain marked synthetic.
- A blocked readiness result returns without initializing model weights.

## Browser source-byte decode path
- `decodeDh80VerifiedSourceAudioToPcm(manifest, sourceAudioBytesBySampleId, options)` first verifies the SHA-256 of each original audio byte stream, then passes an isolated copy of that same byte stream to native `AudioContext.decodeAudioData`.
- It accepts mono decoded audio only, checks duration, resamples locally to 16 kHz, validates PCM range, and returns in-memory PCM plus the independently computed source hash.
- `trainDh80CtcFromBrowserSourceBytes(manifest, sourceAudioBytesBySampleId, options)` connects that decode path directly to the verified DH-80 compiler and DH-78 readiness-gated trainer.
- The resulting binding is `SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS`; no caller-supplied unrelated PCM buffer is accepted by this path. Audio remains local and is not uploaded or persisted.
- Browser codec support and iPhone Safari decoding still require real-device testing. Current Node tests use a deterministic AudioContext double and do not establish browser codec compatibility.
- The 16 kHz conversion uses linear interpolation; this is a functional baseline, not a high-quality audio resampler.


## Explicit recording-domain rights scope
- A singing recording requires the exact DH-39 usage-scope declaration `singing_model_training` (the phrase `singing model training` is accepted after normalization).
- A mixed recording requires both `includeMixed: true` and the separate `mixed_speech_singing_model_training` scope.
- `speech_model_training`, generic `training`, or text that merely contains the word “singing” is not authorization for singing-model training.
- Multiple explicit scopes may be separated by comma, semicolon, or pipe. Scope is checked consistently by PCM compilation and original-byte verification.

## Browser source-bytes → training → checkpoint path
- `trainDh80CtcFromBrowserSourceBytes(manifest, sourceAudioBytesBySampleId, options)` hashes each original audio byte stream, decodes those exact bytes through browser `AudioContext.decodeAudioData`, resamples to mono 16 kHz PCM, compiles DH-42/DH-49 46D features, and invokes DH-78 training.
- If and only if DH-78 returns trained model parameters, the path serializes a DH-79 checkpoint with the training configuration, speaker/sample split, aggregate and per-singer metrics, source-audio hash evidence, and SHA-256 integrity digests.
- The checkpoint contains model parameters and metadata only; source audio, decoded PCM, and annotation payloads are not embedded.
- If the readiness gate blocks training, no model checkpoint is emitted.
- The browser decoder test uses a synthetic AudioContext double and synthetic audio bytes. Real browser codec support, real singing corpus training, held-out singer PER, and iPhone Safari remain **REQUIRES TEST**.

- Source files may use any sample rate allowed by the DH-39 manifest. The browser decoder resamples the verified decoded waveform to the model's canonical mono 16 kHz PCM; the compiler validates the resampled PCM rate rather than incorrectly requiring the original file to already be 16 kHz.

## Local training workbench and CPU worker
- `dh80-local-training-workbench.html` accepts a DH-39 corpus manifest and multiple local audio files. It maps files by `audio.fileName`, falling back to the sample ID as the filename stem.
- The browser validates the manifest, singing-specific usage scope, mono-channel requirement, sample coverage, and the default speaker-diverse minimum before enabling training.
- Original source bytes are SHA-256 verified and decoded in the browser. The resulting PCM and the same verified source bytes are transferred together to `dh80-training-worker.mjs`; CTC feature compilation and training run in a module Worker to keep the UI responsive.
- The Worker returns aggregate train/validation/test metrics, per-singer test metrics, and a DH-79 checkpoint only when the readiness gate passes. It does not return or persist source audio or PCM.
- Worker provenance records `WORKBENCH_CALLER_ASSERTED_DECODED_PCM_PAIRED_WITH_SOURCE_BYTES_NOT_INDEPENDENTLY_VERIFIED`; this is a workbench execution-path declaration only. It does not cryptographically prove that PCM values derive from the original bytes, and the result explicitly sets `pcmDecodeBindingIndependentlyVerified:false`.
- The workbench deliberately does not relax the 14-singer / 28-recording default gate. It does not accept stereo input, perform source separation, or generate automatic lyric/phoneme labels.
- Node worker-core tests use synthetic audio and relaxed policy solely to exercise the software path. Browser Worker, browser codec compatibility, actual corpus training, held-out singer accuracy, and iPhone Safari remain **REQUIRES TEST**.

## Workbench entry
The browser workbench is `dh80-local-training-workbench.html`. It requires a valid training-ready DH-39 manifest and source audio files. The DH-40 annotation workbench currently exports rights fields as undeclared placeholders; those must be truthfully completed and reviewed before a corpus can pass DH-39 validation. No automatic consent or rights evidence is created by DH-80.

- The workbench can import multiple individual DH-40 sample JSON exports or one complete DH-39 manifest. It exposes per-sample rights basis, evidence reference, exact usage scope, consent confirmation, annotator ID, reviewer ID, and annotation/review dates, then allows export of a validated manifest. These are user-entered declarations only; no consent evidence is authenticated or generated.

## DH-78 per-phone error analysis (DH-80 workbench)

- DH-78 now aligns each greedy CTC phone hypothesis against its human-reviewed reference sequence using deterministic edit-distance backtracking.
- Evaluation reports correct matches, substitutions, deletions, insertions, per-reference-phone counts, and a sparse substitution confusion matrix. DH-80 displays these diagnostics for the held-out test split alongside aggregate and per-singer greedy PER.
- The analysis is sequence-level edit alignment only. It is not acoustic forced alignment, calibrated confidence, automatic lyric recognition, or proof of singing accuracy.
- Metrics remain meaningful only relative to the supplied human-reviewed phone labels and the caller-provided corpus. Synthetic fixtures validate counting logic, not real-world model quality.
