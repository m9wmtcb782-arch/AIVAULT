# DH-94 — Music lip-sync experimental lab entry

This page is the static entry point for the current local music-processing workflow.

## Existing and new tools
- DH-40: existing local human annotation workbench for time-aligned phoneme intervals.
- DH-90: new local Log-Mel sample extractor. It does not replace or reuse DH-86, which remains the existing final human performance review gate.
- DH-89: compiles DH-90 feature frames with approved DH-40 intervals and a separately supplied rights declaration; trains the DH-51 duration model.
- DH-87: trains and runs the DH-65 CPU CTC baseline; can export frame posteriors.
- DH-88: passes posterior frames and the DH-51 duration model into the DH-63 forced aligner.

## Requirements and status
Node.js 22+ is required for local CLI steps. The browser tools run locally in the browser. No external inference API, paid service, cloud upload, Supabase change, or new GitHub Actions workflow is required.

The full chain has passed local synthetic integration tests. This does not establish real singing recognition accuracy, natural lip-sync, or production readiness. Human phone labels and alignment review remain mandatory. Real audio, iPhone Safari, held-out singer evaluation, viseme mapping, audio-clock rendering, and final video export remain REQUIRES TEST.

DH-86 remains unchanged and continues to mean the existing human performance review / release-evidence gate.
