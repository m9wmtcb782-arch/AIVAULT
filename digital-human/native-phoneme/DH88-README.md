# DH-88 — CTC posterior to singing forced-alignment adapter

## Purpose
DH-88 connects a DH-87 posterior export to the DH-63 duration-constrained singing forced aligner. It consumes an already supplied phone sequence and a separately trained DH-51 log-normal phone-duration model.

## Command

```sh
node dh88-ctc-to-singing-alignment.mjs align \
  --posterior ctc-posterior.json \
  --duration-model dh51-duration-model.json \
  --out alignment-candidate.json
```

Optional controls:
- `--min-duration-frames` (default 1)
- `--max-duration-frames` (default 120; DH-63 hard limit)
- `--duration-weight` (default 1)
- `--overwrite` (explicit replacement only)

## Input contract
- Posterior schema: `DH87_CTC_POSTERIOR_FRAMES_V1`.
- Uses `phonePosteriorFrames`, which excludes the CTC blank class, and the exact `phoneInventory` order.
- Uses `targetPhones` from the reviewed DH-86 sample; it does not infer lyrics or generate phonemes.
- Requires a DH-51 model with architecture `AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1` and exactly matching phone inventory order.
- Uses the posterior file's frame hop and source audio SHA-256.

## Output
Produces a `DH63_SINGING_FORCED_ALIGNMENT_V1` candidate with frame-relative boundaries and source-audio absolute millisecond boundaries. All outputs remain explicitly marked as requiring human review.

## Limitations
- This is forced alignment, not lyric transcription.
- The DH-63 aligner forces the supplied phone sequence to cover every frame; it does not model silence.
- DH-51 duration priors must be trained and evaluated on real singing data.
- No phoneme-to-viseme mapping, audio-clock rendering, or final lip-sync video is produced.
- Synthetic duration fixtures only test the interface; they do not validate singing alignment accuracy.

## Verification
Eight Node 22 tests pass, covering matching/mismatched duration models, posterior schema, source hash, bounded search budget, overwrite safety, and source timeline offsets. Real DH-51 model, real singing corpus, browser integration, and human boundary review remain REQUIRES TEST.
