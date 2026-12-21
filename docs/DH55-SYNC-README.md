# DH-55 — Phoneme/viseme and singing-contour timeline bridge

DH-55 converts caller-supplied, timestamped phone segments plus DH-54 pitch events into a frame-rate viseme timeline.

## Capabilities
- Preserves original phone boundaries; does not silently retime them.
- Accepts caller-supplied phone-to-viseme mappings only.
- Carries unresolved and unmapped phones forward as unresolved/null visemes.
- Adds overlapping DH-54 pitch-event labels and F0 summaries to phone segments and output frames.
- Generates deterministic 24–60 fps timeline frames.
- Binds output to source audio SHA256 and validates segment ordering/ranges.

## API
```js
const timeline = createDH55PhonemeVisemeTimeline({
  phoneSegments,
  singingTimeline,
  visemeMap,
  durationMs,
  frameRate: 30,
  sourceAudioSha256
});
```

## NOT VERIFIED / limits
- This is a timeline bridge, not ASR, lyric recognition, or forced alignment.
- Phone boundaries must come from an upstream caller/model and remain marked for review.
- Viseme mapping must be provided by the caller; no fabricated default mapping.
- No facial blendshape deformation, playback, real-time renderer, or iPhone Safari test.
- Synthetic fixtures only; no real singing corpus or lip-sync quality measurement.


## Mainline safeguards
- Duration is capped at 10 minutes, output at 36,000 frames, phone segments and pitch events at 50,000 each, and viseme mappings at 512.
- Phone segments and pitch events must be ordered and non-overlapping; source hashes and durations must agree when supplied.
- Output is a timestamped viseme/pitch overlay only. It does not deform a face, drive a renderer, or verify the underlying phoneme alignment.

## Mainline safeguards
- Duration is capped at 10 minutes, output at 36,000 frames, phone segments and pitch events at 50,000 each, and viseme mappings at 512.
- Phone segments and pitch events must be ordered and non-overlapping; source hashes and durations must agree when supplied.
- Output is a timestamped viseme/pitch overlay only. It does not deform a face, drive a renderer, or verify the underlying phoneme alignment.