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

## Long-song chunked alignment core

`runDh75ChunkedSingingAlignment` combines bounded DH-75 known-phoneme alignments into one DH-48-compatible candidate timeline:

```js
import { runDh75ChunkedSingingAlignment } from "./dh75-chunked-singing-alignment.mjs";
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";

const candidate = runDh75ChunkedSingingAlignment({
  sourceAudioSha256: fullSourceAudioSha256,
  loadedCheckpoint: dh79VerifiedDh78Checkpoint,
  durationModel: approvedDh83DurationPrior,
  chunks: [
    {
      sourceStartMs: 0,
      spectrum: firstDh42Spectrum,
      phonemes: firstHumanReviewedPhoneSequence
    },
    {
      // Start at the previous chunk's analyzed frame coverage, not its raw
      // PCM duration. DH-42's centered analysis window intentionally overlaps.
      sourceStartMs: firstDh42Spectrum.frames.length * firstDh42Spectrum.hopMs,
      spectrum: secondDh42Spectrum,
      phonemes: secondHumanReviewedPhoneSequence
    }
  ]
});

const dh48Candidate = buildDH48VisemeTimeline(candidate);
```

Chunk contract:
- Every chunk uses the same full-source SHA-256, DH-79 verified checkpoint, phone inventory, hop size and DH-83 duration prior.
- Each chunk supplies a DH-42 spectrum and a human-reviewed phoneme sequence. This is not ASR or automatic lyric transcription.
- The next chunk's `sourceStartMs` equals the previous chunk's analyzed frame coverage (`frameCount * hopMs`). The preceding raw PCM window may extend beyond that boundary; this overlap preserves DH-42's centered analysis windows without gaps in the analyzed frame timeline.
- Each chunk must remain within DH-75/DH-74 limits. The combined runner allows up to 48 chunks, 60,000 frames and 10 minutes of source audio; DH-74's per-chunk compute budget still applies.
- The final source-audio tail not represented by analyzed frame coverage must be no more than 100 ms.
- Output remains `CANDIDATE_REQUIRES_HUMAN_REVIEW`; it is not production-approved and does not certify real singing accuracy.

This module is an alignment core only. A local audio-to-DH-42-spectrum workbench, transcript/G2P review flow, approved DH-56 singing map and end-to-end video export are still required for a user-facing song-to-video workflow.
