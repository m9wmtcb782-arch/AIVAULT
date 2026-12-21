# DH-57 — CPU expression and blink runtime

DH-57 adds a separate facial-expression and blink layer alongside DH-56 mouth/viseme control.

## API

```js
const controller = createDH57ExpressionBlinkController({
  mesh,
  expressionProfiles: {
    neutral: {},
    concerned: { browInnerUp: 0.8 }
  },
  expressionTargets: { browInnerUp: 0 },
  blinkTargets: { eyeBlinkLeft: 1, eyeBlinkRight: 1 },
  smoothingMs: 45
});

controller.setTimeline({
  expressionFrames: [
    { timeMs: 0, expression: "neutral" },
    { timeMs: 500, expression: "concerned" }
  ],
  blinkEvents: [{ startMs: 250, durationMs: 120 }],
  durationMs: 1000
});
controller.updateFromAudio(audioElement, 16.67);
```

## Behavior
- Expression profiles and keyframes are explicitly supplied by the caller.
- Interpolates expression weights over time.
- Produces smooth symmetric blink pulses from explicit blink events.
- Synchronizes against the same audio currentTime clock as DH-56.
- Validates ownership to prevent expression and blink layers from writing the same morph target.
- Does not touch DH-56 mouth targets or any unrelated morph target.

## NOT VERIFIED / limits
- No emotion is inferred from text, voice, or facial imagery. Expression labels are caller-authored animation cues, not emotion recognition.
- Actual morph-target names and compatible GLB face assets have not been verified.
- Tests use mock meshes. Real GLB, browser rendering, audio playback and iPhone Safari remain REQUIRES TEST.
- This is a CPU controller layer, not a complete renderer or face reconstruction model.
