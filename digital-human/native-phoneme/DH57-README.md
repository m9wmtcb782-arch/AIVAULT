# DH-57 — Human-reviewed singing performance expression tracks

## Purpose
Converts explicitly reviewed performance cues into DH-18-compatible facial animation channels and optionally merges them with an existing phoneme-to-viseme clip.

## Supported cue types
- breath
- sustain
- melisma
- vibrato
- pitch_turn
- accent

Each cue must explicitly specify its face channel, interval, intensity, reviewer, and review date. Vibrato cues may use a bounded oscillation mode (3–9 Hz). No event-to-expression mapping is guessed.

## Controls
- Only accepted, human-reviewed cues are compiled.
- Existing clip duration and source-audio hash must match.
- Conflicting face channels are rejected rather than silently overwritten.
- All generated weights are clamped to [0, 1].
- No source timeline is mutated.

## Limitations
- Vibrato oscillation is an authored visual control, not audio-derived pitch tracking.
- No emotion recognition, facial identity inference, or mesh deformation.
- Actual rendering and iPhone/browser playback require separate integration and testing.
