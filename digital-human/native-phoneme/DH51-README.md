# DH-51 — CPU performance timeline compiler

## Purpose
Compile DH-50 phone-level viseme cues into a deterministic renderer-neutral mouth animation event track.

## Guarantees
- Preserves original phone start/end timestamps.
- Emits stable ordered events on `face.mouth.viseme`.
- Adds bounded blend-in/blend-out envelopes that cannot exceed half the cue duration.
- Carries upstream review state and unmapped visemes forward.
- Retains source audio SHA-256 provenance.

## Not implemented
- No GLB morph-target or skeleton binding.
- No audio playback clock or real-time renderer.
- No viseme-to-morph target mapping is assumed.
- No iPhone Safari or actual singing test.

This is the scheduling bridge between DH-50 and a future renderer adapter, not a finished lip-sync playback engine.
