# DH-40 — Browser Annotation Workbench

Status: local browser annotation UI prototype. It does not upload audio.

## Implemented
- Select and decode a local audio file with Web Audio API.
- Draw a downsampled waveform in a canvas.
- Pointer drag to select a time interval; click to set playback position.
- Add/edit/delete manual annotation units with start/end milliseconds, text, phone, tone, confidence, and event kind.
- Mark breath, sustain, vibrato, melisma, syllable, word, and other events.
- Export JSON and CSV locally.

## Important export limitations
- The browser calculates a local SHA-256 fingerprint for the selected audio file; this identifies the bytes but does not prove ownership, consent, or usage rights.
- Rights and consent fields deliberately remain undeclared and false.
- Annotator identity is a local placeholder.
- Exported samples are NOT ready for model training until audio hash, rights evidence, usage scope, consent, and verified annotator/reviewer metadata are completed.
- The UI does not automatically transcribe, run G2P, align singing, or train a model.

## Browser validation
Requires a modern browser with Web Audio API and a supported audio codec. iOS Safari and real device testing remain REQUIRES TEST.
