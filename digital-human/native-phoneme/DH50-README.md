# DH-50 — CPU phoneme sequence decoder

## Purpose
DH-50 adds a first-order Markov transition model estimated from training-speaker annotations and a Viterbi decoder for caller-supplied acoustic emission probabilities.

## Architecture
- Transition estimation uses only speaker IDs in the DH-48 split manifest's training partition.
- Additive smoothing prevents zero-probability transitions.
- Viterbi decoding combines per-frame acoustic emissions with learned transition probabilities.
- Pure JavaScript CPU; no third-party model weights, paid APIs, network access, or CUDA requirement.

## API
- `trainPhoneTransitionModel(compiledSamples, { splitManifest, smoothing })`
- `decodePhoneSequence(emissionProbabilities, transitionModel)`

## Data and evaluation boundaries
- The split manifest must declare `leakageChecked: true` and provide a non-empty training speaker list.
- Only samples belonging to training speakers contribute transition counts.
- The decoder expects an emission-probability vector per frame from a separate acoustic model.
- This module does not itself generate acoustic emissions and does not yet wire DH-49 outputs into full-sequence decoding.
- Test fixtures are synthetic and do not establish real speech or singing accuracy.
- DH-47 rights/consent gates are declarations, not independent legal verification.

## Limitations
- First-order Markov transitions do not capture long-range linguistic context.
- No CTC blank handling, lexicon, language model, forced alignment, singing-specific duration model, or viseme generation.
- No real corpus, deployment, audio upload, backend/Supabase, agent-role, or GitHub Actions workflow changes.
- Browser/iPhone integration and performance benchmarks remain REQUIRES TEST.
