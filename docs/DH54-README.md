# DH-54 — Singing phone/prosody timeline fusion

DH-54 composes timestamped phone intervals with DH-51 signal-level prosody review and optional DH-50 CTC sequence candidates.

## Inputs
- DH-42-style spectrum feature timeline with timestamped frames, RMS, spectral flux and F0.
- Ordered phone intervals, such as DH-45 run-length decoder output or reviewed forced-alignment segments.
- Optional caller-supplied note events (for example, from a separate note transcription module).
- Optional CTC frame logits and label vocabulary.

## Outputs
- Per-phone pitch range, voiced coverage, sustained-note candidate and vibrato candidate.
- DH-51 boundary review suggestions, never automatically accepted.
- Caller-supplied note events linked to overlapping phone intervals.
- Optional ranked CTC token hypotheses.

## Explicit non-claims
- DH-50 CTC hypotheses have no timestamps in this module; they are not force-aligned.
- Note events are supplied by the caller; DH-54 does not transcribe melody or MIDI.
- It does not infer a singer's identity, voice type or emotion.
- It does not train or execute a new acoustic model.
- Human review remains required for all phone boundaries and singing interpretation.

## Verification
Synthetic tests cover timeline fusion, phone intervals, note overlap, CTC candidate handling, unresolved segments and invalid inputs. They do not establish singing recognition or alignment accuracy on real recordings.
