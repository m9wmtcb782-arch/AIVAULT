# DH-55 — Local singing benchmark workbench

## Entry point
Open `digital-human/singing-benchmark-lab.html` from the AIVAULT Pages deployment. The page imports the DH-54 evaluator using a relative ES module path and evaluates a user-selected JSON bundle entirely in the browser.

## Bundle contract
The JSON root object contains:

- `manifest`: DH-39 corpus manifest (schema version `1.0.0`).
- `split`: DH-54 speaker-disjoint split with `method: "SPEAKER_DISJOINT_HOLDOUT"`, train/test sample IDs and train/test pseudonymous speaker IDs.
- `references`: array of separately human-reviewed frame references. Each item contains `sampleId`, `sourceAudioSha256`, `reviewerId`, `reviewedOn` (YYYY-MM-DD), and `frames`.
- `predictions`: array of model outputs. Each item contains `sampleId`, `sourceAudioSha256`, `units`, and `frames`.
- `options` (optional): `boundaryToleranceMs`, `maxFrameDeltaMs`, `pitchToleranceCents`.

Frame references use `centerMs`, `voiced`, `f0Hz` for voiced frames, and optional boolean `vibrato`. Prediction frames use `centerMs`, `voiced`, `f0Hz` for voiced frames, and optional boolean `vibratoDetected`.

Phone units use `startMs`, `endMs`, and `phone`. The manifest's approved reference units also include `text`, `tone`, and `confidence`.

## Privacy and integrity
- The workbench reads one JSON file via the browser File API; it does not upload the bundle or audio.
- It does not call network APIs, use localStorage/IndexedDB, or persist data.
- A 25 MiB input cap is enforced.
- The source audio SHA-256 values are compared against the manifest's declared value by DH-54. The browser workbench does not recompute hashes from original audio bytes, so this is a provenance binding supplied by the bundle, not an independent cryptographic attestation.
- The downloaded report may contain pseudonymous sample/speaker IDs and metrics. Store and share it according to the dataset's rights and privacy requirements.

## Limits
- The page scores supplied predictions; it does not run or train a model.
- Synthetic CI tests verify the page contract and metric evaluator only.
- Real singing, accompaniment, vibrato, melisma, and iPhone Safari performance remain REQUIRES TEST.
- No real-world accuracy claim is made by a successful CI run.
