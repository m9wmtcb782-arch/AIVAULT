# DH-34 — Audio and Model Provenance Hash Correction

## Defect
The DH-26 wrapper previously populated sourceAudioSha256 from recognition.model.sha256. That value identifies the acoustic model artifact, not the user's source audio. This mislabeled provenance.

## Correction
- alignMandarinLyrics accepts an optional sourceAudioSha256 supplied by the caller.
- The value must be a 64-character hexadecimal SHA-256 or null.
- The model artifact hash is returned separately as modelSha256.
- When no source audio hash is supplied, sourceAudioSha256 remains null. The wrapper never substitutes a model hash.

## Caller contract
The upstream caller should hash the original audio bytes before decoding/resampling and pass that digest as sourceAudioSha256. This module does not claim to compute the audio digest itself.

## Verification
Focused local tests cover:
- caller-provided audio hash preserved independently of model hash;
- absent audio hash remains null;
- malformed audio hash rejected;
- G2P text-unit conversion still preserves punctuation boundaries.

The focused wrapper tests use injected fake acoustic inference and a mocked alignment dependency; real DH-25 inference and end-to-end audio alignment remain NOT VERIFIED.

No Supabase, secrets, roles, workflows, existing UI, paid APIs, or second-base changes.
