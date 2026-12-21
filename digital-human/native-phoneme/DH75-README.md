# DH-75 — CTC acoustic posterior and known-phoneme alignment bridge

## Purpose
DH-75 converts DH-42 spectral frames into the exact DH-49/DH-42/DH-45 46D feature vector, runs the DH-78 CPU CTC MLP through the DH-79 integrity-verified checkpoint adapter, removes the CTC blank class, and passes normalized phone scores to DH-74.

## Pipeline
1. Decode local audio to mono PCM and compute the original-file SHA-256.
2. Run DH-42 with the checkpoint-bound 16 kHz / 25 ms / 10 ms / 512 FFT / 40 Mel contract.
3. Convert each spectrum frame into the exact 46D DH-49 feature vector.
4. Load a DH-79 checkpoint with `loadDh79Checkpoint`.
5. Run DH-78 frame posteriors; remove blank probability and renormalize phone classes for DH-74.
6. Supply the human-reviewed phoneme sequence and compatible DH-83 duration model to `runDh75SingingAlignment`.

## APIs
- `runDh75AcousticPosterior({ spectrum, loadedCheckpoint, sourceAudioSha256 })`
- `runDh75SingingAlignment({ spectrum, loadedCheckpoint, sourceAudioSha256, phonemes, durationModel, alignmentOptions })`

## Limits
- The caller supplies the phoneme sequence; no ASR, lyric transcription, G2P, or automatic forced transcription is performed.
- Removing blank and renormalizing produces derived alignment scores, not calibrated posteriors conditioned on nonblank.
- DH-78 is a small CPU MLP baseline. No real singing corpus accuracy is established.
- DH-79 SHA-256 verifies payload integrity, not trusted training provenance, rights, or accuracy.
- Human review remains mandatory. Accompaniment, vibrato, melisma, source separation, and iPhone Safari are NOT VERIFIED.

CPU-only. No external weights, network inference, paid APIs, upload, persistence, or Supabase writes.


## Duration prior source
The alignment pipeline now consumes DH-83, which compiles per-phone log-normal duration statistics from approved, human-reviewed DH-39 annotation boundaries. DH-83 requires observations from multiple speakers and refuses to invent unseen-phone priors. See `DH83-README.md`.


## Reviewer-gated DH-55 viseme bridge
- `buildDh75ReviewedVisemeTimeline` connects a DH-75 candidate alignment to DH-55 only after an explicit reviewer attestation, a source-audio hash match, a complete manually reviewed phone/boundary sequence, and a DH-56 map whose status is `APPROVED_ENTRIES_ONLY`.
- The reviewer may adjust boundaries; the adapter preserves the reviewed boundaries and checks that the reviewed phone sequence matches the DH-75 candidate sequence.
- It rejects unreviewed candidate alignments, changed audio hashes, overlapping boundaries, phone-sequence changes, missing approved viseme entries, and mismatched DH-54 source timelines.
- The result is `reviewReady: true`, but `productionEligible: false`. Human attestation is caller-supplied and is not cryptographically authenticated by this adapter. The DH-56 map's schema/status is checked here; its underlying DH-70 rights/corpus evidence must have been validated by the caller when compiling the map.
- The existing DH-56 candidate map currently has zero approved entries; therefore this bridge cannot produce a production-eligible Dark Star singing map until rights-cleared evidence is reviewed and DH-70 approves the required phones.
- This is a synthetic contract test, not real singing/video calibration. No default phoneme mapping or facial weights are invented.
