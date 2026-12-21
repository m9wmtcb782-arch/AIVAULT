# DH-53 — HPSS Acoustic Comparison Probe

DH-53 runs the existing DH-51 HPSS decomposition, then applies DH-42 CPU acoustic analysis to three signals:
1. Original mono PCM.
2. HPSS harmonic component.
3. HPSS percussive component.

## API
`compareDH53HpssAcoustics(pcm, { sampleRate, sourceAudioSha256, hpss, acoustic })`

The caller supplies locally decoded mono PCM and its independently computed SHA-256. The output includes per-stream voiced-frame ratios, median F0/confidence, aligned feature frames, HPSS reconstruction diagnostics and paired F0 differences.

## Interpretation
This is an experiment to compare signal descriptors before/after HPSS. It does **not** prove the harmonic component contains cleaner vocals. Sustained instruments may dominate harmonic F0; consonants may appear in the percussive component.

## Test
`node --test digital-human/native-phoneme/dh53-hpss-acoustic-comparison.test.mjs`

Synthetic tests validate composition, provenance, frame alignment and conservative labels. Real rights-cleared song evaluation, listening tests, vocal leakage measurements and iPhone Safari performance remain REQUIRES TEST.

No audio upload, network inference, paid API, CUDA, Supabase, workflow, role or second-base changes.


## Integration status

This PR carries the DH-51 HPSS implementation as its dependency and targets the existing DH-44 native phonetic test branch so the repository's current Node regression workflow can validate the combined stack. CI must pass on the exact PR head before merge.
