# DH-44 — AIVAULT Native Phonetic Training Core

## Ownership
This is AIVAULT-authored CPU code. It has no G2pM, Charsiu, external dictionary, pretrained weights, ONNX, cloud inference, or paid service dependency.

## Pipeline
DH-37 parses Pinyin into AIVAULT initial/final/tone units.
DH-38 maintains the owned, provenance-reviewed pronunciation lexicon.
DH-39 validates rights-cleared speech/singing samples and time-aligned annotations.
DH-40 provides local manual audio annotation.
DH-44 compiles only approved DH-39 samples with explicit consent and a training usage scope, then trains a contextual character-level structured perceptron and decodes with Viterbi.

## Annotation convention for DH-44
Each training unit represents exactly one Han character. `unit.pinyin` stores the Pinyin syllable base (for example `yue`), `unit.tone` stores 1–5, and `unit.phone` remains a separate phone annotation. DH-37 validates the combined syllable (for example `yue4`) and converts it to the native initial/final/tone representation.

## Train
`node tools/digital-human/train_dh44_model.mjs digital-human/native-phoneme/corpus-manifest.json /tmp/aivault-dh44-model.json`

The checked-in corpus manifest is intentionally empty. The only public training API is `trainDH44FromManifest(manifest)`, which enforces DH-39 approval, consent, and training-scope gates before training. The low-level trainer is private to the module. Training will stop until the user supplies approved, rights-cleared, explicitly consented annotations whose usage scope includes model training.

## Boundaries
- This is the first trainable AIVAULT contextual pronunciation model, not a neural acoustic recognizer.
- It learns only readings present in the supplied training corpus; unseen Han characters remain unresolved.
- The model does not claim general Mandarin accuracy from synthetic fixtures.
- It does not yet recognize phonemes from audio, align singing, or generate visemes.
- Model scores are not calibrated probabilities.
- iPhone Safari performance and real-corpus accuracy remain REQUIRES TEST.

## Test
`node --test digital-human/native-phoneme/dh44-native-pronunciation-model.test.mjs`
