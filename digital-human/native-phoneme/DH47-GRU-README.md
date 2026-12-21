# DH-47 — Native CPU Bidirectional GRU Trainer

## What it implements
DH-47 adds a small, pure JavaScript CPU backpropagation-through-time trainer for the DH-46 bidirectional GRU architecture. It creates in-memory weights that are directly compatible with `inferDH46Sequence`, and exposes `inferDH47Sequence` to decode joint phone/tone classes.

## Input contract
`trainDH47FromManifest(manifest, sequencesBySampleId, options)`

Each sample entry is:
```js
{
  sourceAudioSha256: "<64-hex SHA256 from the DH-39 audio manifest>",
  frames: [
    { timestampMs: 10, features: [/* exactly 46 finite DH-45 features */], phone: "a", tone: 1 }
  ]
}
```

The trainer validates the DH-39 manifest, approved annotation status, explicit consent and the `training` usage scope. Every supplied frame must fall inside an approved annotation interval and its phone/tone labels must exactly match that annotation. The caller must ensure the supplied feature frames really derive from the audio whose hash is attested; the hash field is a provenance binding, not an independent recomputation of PCM bytes.

## Leakage-resistant evaluation
- Requires at least three distinct pseudonymous speakers.
- Splits whole speakers into train / validation / test; a speaker cannot appear in more than one split.
- Fits normalization statistics on training speakers only.
- Keeps validation and test speakers out of gradient updates.
- Reports per-class metrics, confusion matrix, unseen-label counts, and validation history.
- Seeded initialization and deterministic sequence order make runs reproducible under the same JS runtime.

## Model
- 46 input features, matching DH-45's 40 Mel bins plus six spectral/prosody features.
- Forward and backward GRU passes; update/reset/candidate gate order.
- Full-sequence BPTT, softmax joint phone/tone head, global gradient clipping, L2 regularization.
- Joint labels are JSON-encoded `[phone, tone]` values and decoded by `inferDH47Sequence`.

## Limitations / safety
- This is a small CPU-first research trainer, not a production speech or singing recognizer.
- Three speakers is only the minimum needed to exercise disjoint splits, not evidence of generalization.
- Features are supplied by the caller; DH-47 does not decode audio or independently hash the PCM.
- Weights remain in memory. No checkpoint serialization, persistence, signing, model registry, or deployment is included.
- No network, CUDA, paid API, upload, or Supabase changes.
- Singing, accompaniment, vibrato, melisma, Mandarin tone accuracy, and iPhone Safari remain REQUIRES TEST.

## Test
`node --test digital-human/native-phoneme/dh47-cpu-gru-trainer.test.mjs`


## Mainline hardening
- Training scope accepts explicit tokens such as `speech_model_training` and rejects substring-only values such as `nottraining`.
- The same source-audio hash cannot be assigned to different speaker identities.
- Train/validation/test partitions are speaker-disjoint; normalization is fitted on training speakers only.
- Estimated CPU training work is capped at 1,000,000,000 operations; seed range is validated.
- Metrics are research diagnostics, not production accuracy.