# DH-48A — AIVAULT Native CTC Core

AIVAULT-authored, pure JavaScript CPU reference implementation of core Connectionist Temporal Classification (CTC) primitives.

## Implemented
- Greedy CTC collapse (merge consecutive repeats, then remove blank).
- Stable log-space forward dynamic programming for CTC target probability.
- Stable log-space backward dynamic programming.
- Per-frame state posterior and derivative of negative log-likelihood with respect to input logits.
- Input validation, including repeated-target minimum-frame constraints.
- Finite-difference gradient test.

## API
- `collapseDH48CTCGreedy(frameLogits, blankIndex = 0)`
- `computeDH48CTCLoss(frameLogits, target, { blankIndex = 0 })`

Logits are a rectangular array indexed as `[time][class]`. Target labels are integer class IDs and must not contain the blank class.

## Scope boundary
This is an objective/decoder primitive, not a complete recognizer. It does not include an acoustic encoder, optimizer, minibatching, data loader, trained weights, pronunciation lexicon, or forced alignment UI. It is not yet connected to DH-46 acoustic model training. No official pretrained weights, ONNX, CUDA, external API, or paid service are used.

Synthetic unit tests can verify algorithm mechanics only. Accuracy on real Mandarin speech, singing, dialects, speakers, and noisy recordings remains **NOT VERIFIED**.


## DH-48 / DH-56 channel compatibility audit

The read-only `dh48-dh56-compatibility-audit.mjs` probes every DH-56 phone through the DH-48 phone mapper and compares the resulting DH-48 viseme channel with its DH-56 candidate morph profile. It verifies that the DH-56 candidate map, DH-57 channel bindings and pinned model manifest all refer to the same GLB Git Blob SHA-1, and that every binding points to the exact manifest target name/index.

The audit does not infer a profile, approve a candidate or generate a production map. It uses a fixed synthetic hash only because the DH-48 builder requires a provenance-shaped input for a phone lookup; this is not a real audio hash or evidence.

Current checked-in inventory: 66 DH-56 phone entries, 27 candidate profiles, 27 GLB bindings, 65 face morph targets and 31 teeth morph targets. DH-48 declares 15 channels including silence; 13 non-silence channels are used by the current phone table, while `TH` is declared but unused. Seven active channels combine phones assigned to multiple DH-56 profiles, so a direct one-profile-per-DH-48-channel adapter would lose phone distinctions. Six channels have one candidate profile group, but they remain unapproved.

All 66 checked-in entries are `candidate`; approved count is zero. Production remains blocked pending real DH-39 singing/mixed corpus evidence and explicit DH-70 review. This audit is diagnostic only.


## DH-48 → DH-56 candidate preview adapter

`dh48-dh56-candidate-preview-adapter.mjs` consumes the per-phone metadata retained by DH-48 (`phones[]`), not the aggregate `visemeTracks[]`. It resolves each exact phone through the existing DH-56 registry, expands the corresponding candidate profile into DH-57 facial controls, and builds a DH-57 glTF morph-weight timeline against the pinned Dark Star manifest/bindings.

This preserves distinctions that aggregate DH-48 channels collapse (for example, `g` and `h` both map to DH-48 `kk`, but DH-56 assigns them different candidate profiles). It requires `includeCandidates: true`, labels both the control timeline and morph timeline preview-only, and always sets `productionEligible: false`. Missing or rejected phones block the complete preview; they are never dropped or guessed.

The adapter is not a production playback path. DH-48 alignment still requires DH-68 human phoneme review, and DH-56 candidate profiles still require DH-70 rights-cleared audio/video evidence approval. The adapter does not load GLB, play audio, mutate a renderer, upload or persist data.
