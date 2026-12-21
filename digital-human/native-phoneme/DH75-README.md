# DH-75 — CTC acoustic posterior and known-phoneme alignment bridge

## Purpose
DH-75 converts DH-42 spectral frames into the exact DH-49/DH-42/DH-45 46D feature vector, runs the DH-78 CPU CTC MLP through the DH-79 integrity-verified checkpoint adapter, removes the CTC blank class, and passes normalized phone scores to DH-74.

## Pipeline
1. Decode local audio to mono PCM and compute the original-file SHA-256.
2. Run DH-42 with the checkpoint-bound 16 kHz / 25 ms / 10 ms / 512 FFT / 40 Mel contract.
3. Convert each spectrum frame into the exact 46D DH-49 feature vector.
4. Load a DH-79 checkpoint with `loadDh79Checkpoint`.
5. Run DH-78 frame posteriors; remove blank probability and renormalize phone classes for DH-74.
6. Supply the human-reviewed phoneme sequence and compatible DH-81 duration model to `runDh75SingingAlignment`.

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
The alignment pipeline now consumes DH-81, which compiles per-phone log-normal duration statistics from approved, human-reviewed DH-39 annotation boundaries. DH-81 requires observations from multiple speakers and refuses to invent unseen-phone priors. See `DH81-README.md`.
