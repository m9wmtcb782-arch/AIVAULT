# DH-40 — Browser Annotation Workbench

Status: local browser annotation and acoustic-feature export prototype. Audio and derived features stay in the browser until the user explicitly exports a local JSON file.

## Implemented
- Select and decode a local audio file with Web Audio API.
- Compute the source file SHA-256 locally; this identifies bytes but does not prove ownership, consent, or annotation accuracy.
- Draw a downsampled waveform in a canvas.
- Pointer drag to select a time interval; click to set playback position.
- Add/edit/delete manual annotation units with start/end milliseconds, text, phone label, Pinyin syllable base, tone, confidence, and event kind.
- Record a rights basis, evidence reference, training usage scope, and explicit user consent declaration. These are user declarations, not independently verified legal proof.
- Run DH-41/DH-42 local analysis; after analysis, JSON export includes the DH-42 acoustic feature object required by DH-46.
- Export JSON and CSV locally; CSV includes phone and Pinyin separately.
- No raw audio is uploaded.

## DH-44 / DH-46 training handoff
- `phone` is the phone-level annotation field.
- `pinyin` is the full Pinyin syllable base without tone digits (for example `yue`); `tone` stores 1–5.
- DH-44 requires one reviewed annotation unit per Han character for its current text pronunciation training path.
- DH-46 uses phone labels and DH-42 frame features to train the native acoustic classifier.
- Only approved annotations, valid reviewer metadata, a valid rights basis/evidence reference, explicit consent, and a usage scope containing `training` pass the training gates.
- Exported JSON is not training-ready unless all required declarations and annotations are accurate.

## Limitations
- No automatic transcription, G2P inference, forced alignment, or model training occurs in this UI.
- DH-42 Mel/F0 descriptors are not phoneme probabilities.
- iOS Safari and real-device testing remain REQUIRES TEST.
