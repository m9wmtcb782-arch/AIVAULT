# DH-48 — AIVAULT Native Mandarin Phone-to-Viseme Bridge

## Purpose
DH-48 converts the timestamped phone segments produced by DH-47 into mouth-shape (viseme) keyframe tracks. It is an AIVAULT-owned, dependency-free JavaScript CPU rule engine.

## Pipeline
1. DH-44 resolves known text into Pinyin and DH-37 phone units.
2. DH-46 produces acoustic frame scores from DH-42 features.
3. DH-47 aligns the known phone sequence to the acoustic frames.
4. DH-48 maps each aligned DH-37 phone to a named DH-18 viseme and builds smoothed keyframes.
5. The returned `visemeTracks` use the DH-18 animation clip channel/keyframe shape and can be adapted into `createHumanAnimationClip()` when the DH-18/20 branch is integrated with the DH-44/47 branch.

## Mapping
- Initials use explicit consonant-to-viseme groups (e.g. b/p/m → PP; f → FF; zh/ch/j/q → CH).
- Finals use explicit Mandarin vowel-shape groups (e.g. a/an/ang → aa; i/in/ing → I; u/ou → U).
- Silence phones map to sil and do not create mouth movement.
- Unknown phones are rejected with `DH48_PHONE_UNMAPPED`; no fallback guess is made.
- Tone is preserved as metadata. Tone is not converted into a mouth shape.

## Output and provenance
- DH-18-compatible `visemeTracks` with seconds-based keyframes and weights in [0,1].
- Per-phone metadata preserves character, Pinyin, tone, DH-47 mean score and frame count.
- The source audio SHA-256 and source model version are preserved.
- Optional `durationSeconds` can extend the clip past the last phone to retain trailing silence.

## Limits
- DH-48 consumes a DH-47 alignment; it does not decode audio, recognize lyrics, or perform forced alignment.
- Phone-to-viseme mapping is rule-based and requires phonetic review.
- The envelopes are simple attack/release smoothing, not a learned coarticulation model.
- No face mesh or morph-target deformation is implemented here.
- Singing pronunciation, consonant timing and vowel mouth shapes require validation on real, rights-cleared singing recordings.
- Synthetic tests prove code paths only; they do not establish perceptual quality or singing accuracy.

## Verification
Run the repository's existing Node test workflow. No workflow files are changed by this PR.


## DH-48 Morph Runtime integration
- `dh48-viseme-track-morph-runtime.mjs` consumes the builder's `aivault.dh48.native-viseme-timeline.v1` directly; no schema translation is required.
- Caller supplies explicit GLB morph-target profiles. The runtime does not infer target names or phonetic correctness.
- Node integration tests feed actual `buildDH48VisemeTimeline()` output into the runtime and verify morph influence changes and source-audio hash continuity.
- Browser smoke uses the builder's output to drive Dark Star GLB face and teeth morph arrays.
- Browser fixture remains synthetic DH-47 alignment data; real singing and human-approved profile quality remain REQUIRES TEST.
