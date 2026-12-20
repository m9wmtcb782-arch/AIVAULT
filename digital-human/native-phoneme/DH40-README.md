# DH-40 — Browser Annotation Workbench

Status: local browser annotation UI prototype. It does not upload audio.

## Implemented
- Select and decode a local audio file with Web Audio API.
- Compute the source file SHA-256 locally; this identifies bytes but does not prove ownership, consent, or annotation accuracy.
- Draw a downsampled waveform in a canvas.
- Pointer drag to select a time interval; click to set playback position.
- Add/edit/delete manual annotation units with start/end milliseconds, text, phone label, Pinyin syllable base, tone, confidence, and event kind.
- Mark breath, sustain, vibrato, melisma, syllable, word, and other events.
- Export JSON and CSV locally.
- Rights and consent remain undeclared/false in exports; annotator identity remains a local placeholder.

## DH-44 training handoff
- `phone` is the phone-level annotation field.
- `pinyin` is the full Pinyin syllable base without tone digits (for example `yue`); `tone` stores 1–5.
- DH-44 requires one reviewed annotation unit per Han character for its current training path.
- Exports are NOT training-ready until rights evidence, explicit consent, model-training usage scope, and verified annotator/reviewer metadata are completed.

## Limitations
- No automatic transcription, G2P inference, forced alignment, or model training occurs in this UI.
- iOS Safari and real-device testing remain REQUIRES TEST.
