# DH-51 — Singing sustain, vibrato and phoneme-boundary review

DH-51 analyzes DH-42 CPU spectrum/F0 features alongside existing human-annotated phoneme segments.

## Capabilities
- Sustained-note candidate detection from duration and voiced-frame coverage.
- Median F0 and pitch-distribution summaries.
- Local-median detrending of log-F0 and periodic modulation analysis.
- Vibrato candidate rate and peak-to-peak pitch extent estimates, only when enough cycles are observed.
- RMS/spectral-flux transition proposals around existing phone boundaries.
- Timeline report keeps pitch dynamics and boundary suggestions separate.
- All boundary outputs remain review-only and are never auto-accepted.

## API
```js
const dynamics = analyzeSingingSegment(features, segment);
const boundary = suggestSingingPhoneBoundaries(features, segment);
const report = analyzeSingingTimeline(features, segments);
```

## Important limits / NOT VERIFIED
- Uses DH-42 autocorrelation F0; octave errors and accompaniment tracking remain possible.
- Periodic pitch modulation is only a vibrato candidate, not a musical judgment.
- A sustained vowel may have no clear RMS/spectral-flux boundary.
- Does not recognize lyrics/phonemes, transcribe notes, separate accompaniment, or perform forced alignment.
- Synthetic fixtures only. No human singing corpus, professional singer, microphone, browser, or iPhone Safari validation.
- No singing recognition accuracy claim.


## Mainline safeguards
- Analysis is capped at 30,000 frames, 10 minutes and 5,000 ordered non-overlapping segments.
- Frame timestamps must be strictly increasing; boundary suggestions remain unaccepted until human review.
- Segment extraction and boundary search use indexed frame windows rather than rescanning the full recording for every segment.