# DH-48 — AIVAULT Native Phoneme-to-Viseme Bridge

## Purpose
DH-48 converts the timestamped phone segments emitted by DH-47 into smooth viseme weight tracks using an AIVAULT-owned deterministic CPU rule map. It is the bridge between known-text forced alignment and a future facial animation renderer.

## Input and output
- Input schema: `aivault.dh47.forced-alignment.v1`.
- Reads DH-47 `segments[].phone/startMs/endMs`, optional character/Pinyin/tone metadata, model version, and source audio SHA-256.
- Output channels are exactly the DH-18 viseme vocabulary: `sil, PP, FF, TH, DD, kk, CH, SS, nn, RR, aa, E, I, O, U`.
- Emits bounded attack/release keyframes in seconds, plus per-phone provenance.
- Unknown phone labels fail closed. Explicit custom mappings are accepted only when their target is a known DH-18 viseme.
- `createDH48AnimationClip` accepts the DH-18 clip factory as an injected function. This avoids importing an unmerged DH-18 branch into the DH-46/47 branch.

## Verification
Run:
```bash
node --test digital-human/native-phoneme/dh48-native-viseme-bridge.test.mjs
```
Synthetic tests cover Mandarin initial/final mapping, silence, unknown-label rejection, custom mapping validation, ordering/timing, source hash preservation, envelope bounds and the injected clip-factory contract.

## Limits
- Rule-based viseme approximation; no learned mouth-shape model.
- DH-47 scores remain uncalibrated.
- No facial mesh deformation or browser/iPhone rendering in this stage.
- Singing articulation, coarticulation quality and real-audio accuracy remain REQUIRES TEST.
- This is not a completed photo-to-digital-human renderer.
