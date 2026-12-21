# DH-49 — Local PCM to Native GRU Training

## Scope
DH-49 closes the DH-45/DH-47 feature handoff. It accepts local decoded PCM, extracts the same 46-dimensional acoustic descriptors used by DH-45 with DH-42, aligns feature-frame centers to approved DH-39 annotation intervals, then invokes the DH-47 CPU bidirectional-GRU trainer.

## API
`trainDH49FromPcmManifest(manifest, pcmBySampleId, options)`

Each PCM entry:
```js
{
  pcm: Float32Array, // or Float64Array, normalized to [-1, 1]
  sampleRate: 16000,
  sourceAudioSha256: "<manifest audio SHA256>"
}
```

## Processing
- Validates the DH-39 corpus manifest.
- Requires approved annotation, explicit consent, and a `training` usage scope.
- Checks PCM type, finite normalized samples, sample rate, duration, size, and caller-supplied source SHA256 attestation.
- Runs DH-42 CPU STFT/Mel/spectral/prosody extraction with DH-45 settings: 40 Mel bins, 25 ms frame, 10 ms hop.
- Builds 46D feature vectors and assigns phone/tone labels only when frame centers fall inside approved annotation intervals.
- Calls DH-47, retaining speaker-disjoint train/validation/test splits.

## Integrity caveat
The supplied SHA256 is a provenance binding to the manifest, not an independent hash of decoded PCM. The caller must ensure the PCM was decoded from the exact source audio represented by that hash. This module does not decode compressed files or hash their original bytes.

## Limits
- CPU feature extraction plus a small GRU is a research baseline, not production speech or singing recognition.
- No source separation, ASR, forced alignment, singing-specific model, upload, or persistence.
- Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, and iPhone Safari remain REQUIRES TEST.
- No network, CUDA, paid API, or Supabase changes.

## Test
`node --test digital-human/native-phoneme/dh49-pcm-to-gru-training.test.mjs`


## Mainline hardening
- Training usage scopes are checked by token boundary, so `speech_model_training` is accepted and `nottraining` is rejected.
- Spectral centroid is normalized by each recording's Nyquist frequency to avoid a fixed 48 kHz assumption.
- Manifest size is capped at 128 samples and total PCM input at 12,000,000 samples.