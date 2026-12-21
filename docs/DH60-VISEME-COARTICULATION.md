# DH-60 — Mandarin viseme coarticulation timeline

DH-60 is a deterministic CPU timeline generator that consumes the **actual DH-55 output schema** (`phonemes[]`) and caller-supplied viseme control profiles. It generates anticipation/release envelopes so the avatar begins preparing for the next mouth shape before a phone boundary and relaxes after the phone ends.

## Pipeline

1. DH-55 supplies phone boundaries, resolved/unresolved status and the caller's phone-to-viseme mapping.
2. DH-56 supplies the viseme-to-control profiles. Candidate profiles can be previewed, but production compilation still requires DH-62 review and a matching DH-39 rights-cleared singing/mixed corpus record.
3. DH-60 blends the active viseme profiles into per-frame control weights.
4. DH-57 converts those control frames into the pinned Dark Star GLB morph-target timeline.
5. DH-59 applies the timeline to the actual GLB scene using the host audio clock.

## API

```js
const timeline = createDH60VisemeCoarticulationTimeline({
  phonemeTimeline: dh55Timeline,
  rig: { id: "dark-star", controls: bindings.map(binding => ({
    name: binding.channel, min: 0, max: 1, neutral: 0
  })) },
  visemeControls: compiledDh56Map.visemeControls,
  anticipationMs: 70,
  releaseMs: 90
});
```

## Bounds and behavior

- Frame rate: 24–60 fps.
- Duration: at most 10 minutes and 36,000 frames.
- Anticipation and release windows: each 0–250 ms.
- Overlapping source phone intervals are rejected.
- Unresolved or unmapped phones remain neutral; no missing viseme is guessed.
- When adjacent envelopes overlap, their weights are normalized to avoid exceeding the control range.
- Output contains `controls`, `activeVisemes`, `frameIndex` and `timeMs` for DH-57.
- No phoneme recognition, forced alignment, model inference, audio upload or mesh deformation occurs inside DH-60.

## Verification status

Node tests use synthetic fixtures and include an integration path through DH-55, DH-56 candidate preview and DH-57 GLB morph mapping. They verify deterministic control timelines and bounded weights. This is not a measured coarticulation model. Real Mandarin singing quality, diphthong timing, human visual approval and iPhone Safari performance remain **REQUIRES TEST**.
