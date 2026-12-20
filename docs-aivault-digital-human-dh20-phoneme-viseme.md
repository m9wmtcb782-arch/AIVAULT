# DH-20 — CPU Phoneme-to-Viseme Timeline

## Purpose
Convert an already aligned phoneme timeline into AIVAULT DH-18 viseme weight tracks. This is the deterministic timing/mapping stage between an ASR/forced-aligner and the digital-human animation clip.

## Files
- `digital-human/phoneme-viseme.mjs`
- `tests/digital-human-phoneme-viseme.test.mjs`

## Input
```js
{
  durationSeconds: 1.2,
  sourceAudioSha256: "<optional 64-character SHA-256>",
  phonemes: [
    { start: 0.00, end: 0.12, symbol: "M" },
    { start: 0.12, end: 0.44, symbol: "AA" }
  ]
}
```
Times are seconds from the same audio origin. The module accepts common ARPABET, selected IPA symbols and Mandarin Pinyin initials/finals. Unknown symbols are rejected unless an explicit `customMap` maps them to one of DH-18's 15 visemes.

## Output
Returns `aivault-phoneme-viseme-v1` with viseme tracks compatible with `createHumanAnimationClip()` from DH-18. A bounded attack/release envelope smooths transitions; overlapping phones are combined using the maximum weight. The source audio hash is carried as provenance.

## Verification
Synthetic Node tests are authored for ARPABET, Mandarin Pinyin, custom mappings, invalid timing, provenance, smoothing bounds and DH-18 sampler compatibility. Tests have NOT been executed in this environment.

## Explicit boundaries
- Does not decode audio or extract waveform features.
- Does not recognize phonemes, transcribe speech, or perform forced alignment.
- Requires upstream timestamped phonemes. Alignment accuracy is not independently verified.
- Rule-based viseme mapping is an approximation; language, accent and singing articulation may require tuned maps.
- Does not deform a facial mesh: DH-18 carries viseme weights, and DH-19 exports them as animation metadata only.
- Does not claim production lip-sync quality or real-time playback.

## Rollback
Close PR #177 or revert its commits. No main-branch changes, Supabase changes, paid services, secrets, agent roles, GitHub workflows or existing UI files are modified.
