# DH-54 — Singing pitch-contour timeline

DH-54 combines DH-42 F0 frames with DH-51 sustain/vibrato review to create a review-only singing contour timeline.

## Capabilities
- Groups voiced frames into phrases with configurable short-gap tolerance.
- Splits large pitch jumps into separate contour events.
- Estimates median F0, pitch range and linear pitch slope.
- Labels sustained-pitch, vibrato, glide and unstable contour candidates.
- Reports unvoiced gaps and event-level DH-51 dynamics.
- Preserves the source DH-42 analysis; no new audio is uploaded or persisted.

## API
```js
const timeline = analyzeDH54SingingContour(dh42Analysis, {
  minConfidence: 0.55,
  maxGapFrames: 2,
  pitchJumpSemitones: 2.5
});
```

## NOT VERIFIED / limits
- This is heuristic contour segmentation, not a trained singing recognizer.
- F0 can track accompaniment or suffer octave errors.
- Event labels are not musical note transcription, key detection, beat tracking, or vocal-technique diagnosis.
- No lyrics, phonemes, singer identity, source separation or forced alignment.
- Synthetic fixtures only; no real singing dataset or iPhone Safari validation.
