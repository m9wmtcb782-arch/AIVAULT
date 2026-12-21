# DH-69 — Human-reviewed phonemes to Dark Star morph timeline

DH-69 bridges the DH-68 human-reviewed phoneme timeline to the pinned Dark Star GLB morph target inventory.

## Pipeline

`DH-68` human-reviewed phoneme timeline
→ `DH-56` approved phone-to-viseme map (DH-39 corpus evidence required)
→ `DH-55` phone/viseme/pitch timeline
→ `DH-56` coarticulated facial-control timeline
→ `DH-57` GLB morph-weight timeline
→ `DH-59` exact-asset scene adapter and audio-clock player.

## Approval gates

- DH-68 must be exportable, hash-bound, human-reviewed, and contain no needs-review candidates.
- A DH-68 partial timeline is blocked by default. `allowPartial: true` permits preview generation only; it never sets `readyForDH59`.
- DH-56 candidate hypotheses are never used for production morph generation. Only entries with approved review metadata and a matching DH-39 singing/mixed corpus sample are emitted.
- Mapping set, binding manifest and model manifest must reference the same pinned GLB Git blob SHA-1.
- Every reviewed phone must have an approved viseme mapping and every facial-control frame must resolve to an approved profile before the morph timeline is marked ready.
- `createDH69ScenePlayer` requires a ready timeline and delegates exact mesh/morph inventory verification to DH-59.

## Current production state

The committed DH-56 registry currently contains candidate hypotheses, not approved viseme profiles. Therefore the default production call returns `BLOCKED_NO_APPROVED_VISEME_MAPPING` until real singing-corpus annotation, reviewer approval, rights and consent evidence are recorded. Synthetic test fixtures prove the pipeline mechanics only; they do not approve real profiles.

## Runtime boundaries

- DH-69 builds timeline data and can bind it to a caller-loaded Three.js GLTF scene through DH-59.
- It does not start audio playback, render frames, deform a mesh until the returned player's audio-clock method is called, upload files, persist data or access Supabase.
- The caller controls the audio element and synchronizes `player.applyAtAudioTime(audio.currentTime * 1000)`.
- DH-67 model accuracy, sample-rate compatibility, real singing quality, and iPhone Safari performance remain NOT VERIFIED.

## Tests

Synthetic tests construct a DH-68 review result, a rights-cleared DH-39 corpus fixture, two approved DH-56 profile entries, and a mock GLTF scene. They verify DH-55 → DH-56 → DH-57 integration, DH-59 scene binding, unknown/unmapped and partial-review gates, source hash binding and asset fingerprint matching. No synthetic fixture is production approval.
