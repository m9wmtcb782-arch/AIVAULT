# DH-51 — CPU-First Singing Lip-Sync Pipeline

DH-51 composes the existing native pipeline:
1. DH-47 target-text forced alignment.
2. DH-48 phone-to-viseme timeline.
3. DH-49 acoustic articulation assist (RMS/F0, sustain and heuristic vibrato).
4. DH-50 optional rights-gated timing evaluation against reviewed gold annotations.

## API
`buildDH51SingingLipSyncPackage({ alignment, acoustic, gold, options })`

- `alignment`: DH-47 output with `sourceAudioSha256` and ordered segments.
- `acoustic`: DH-42 descriptor using `CPU_STFT_MEL_AUTOCORRELATION`, matching source hash, duration, hop size and frames.
- `gold`: optional DH-50 reviewed evaluation package. When omitted, evaluation is explicitly marked NOT RUN.
- `options`: optional DH-48 envelope/custom mapping, DH-49 sustain threshold, and DH-50 training provenance.

## Output
A single package contains the viseme tracks, phoneme events, auxiliary jawOpen control curve, articulation reports, and optional alignment evaluation. The jaw curve is not a DH-18 viseme channel and must be explicitly mapped by a future rig.

## Run
```bash
node --test digital-human/native-phoneme/dh51-singing-lipsync-pipeline.test.mjs
```

## Limits
This is orchestration, not a new trained model. DH-47 is forced alignment, not automatic speech/lyric recognition. DH-48 mapping is approximate. DH-49 F0/RMS may include accompaniment. No vocal separation, singing classifier, facial mesh deformation, browser/iPhone rendering, or real singing-corpus performance is claimed. CPU-first here means the pipeline orchestration and existing analysis stages run in JavaScript; it does not imply real-time rendering.
