# DH-25 — Mandarin Waveform Phoneme Model Runtime Candidate

## Candidate research
A public MIT-licensed Charsiu model family publishes a Mandarin tiny wav2vec2 frame-classification ONNX model, approximately 40 MB, with 16 kHz mono normalized waveform input and per-frame phone logits at 10 ms resolution. Its companion JS implementation documents a Mandarin g2pM phonemizer and phone vocabulary. This is a candidate for evaluation, not yet an adopted/verified production artifact.

Sources:
- https://huggingface.co/mnaoizyyy/charsiu-js-models
- https://github.com/mnaoizy/charsiu-js
- https://github.com/lingjzhu/charsiu

## Why a separate path
DH-23 log-mel models expect feature matrices. The Charsiu wav2vec2 frame classifier expects normalized raw waveform [1, samples] at 16 kHz. DH-25 therefore adds a separate waveform runtime and does not route raw PCM into the DH-23 feature adapter.

## Runtime
- `digital-human/mandarin-waveform-phoneme-model.mjs`
- `digital-human/mandarin-phone-vocabulary.mjs`
- `tests/digital-human-mandarin-waveform-phoneme-model.test.mjs`

Features:
- Manifest requires an immutable Hugging Face 40-hex revision URL.
- Manifest requires a verified SHA-256 and explicit ordered phone vocabulary.
- Max model size 50 MB.
- Normalizes mono 16 kHz PCM to zero mean/unit variance, matching Charsiu's documented preprocessing.
- ONNX Runtime Web WASM CPU inference.
- Validates [1, samples] input and [1, frames, phones] logits.
- Converts framewise argmax to timestamped phone segments at 10 ms/frame.
- Explicit session release.

## Important blockers / verification
- Immutable upstream model file revision is pinned to `032b596a7a1928ff7284c90d41e8d11d2caeaeea`.
- Exact upstream model artifact SHA-256 has NOT yet been obtained/verified.
- The exact ordered vocab_zh.json content must be supplied and verified against the selected model revision.
- The candidate factory pins the immutable URL and ordered label inventory. It intentionally requires a real SHA-256 calculated from the exact model bytes before download/inference can be enabled.
- Tests are authored but NOT EXECUTED.
- Real model inference, Chinese accent coverage, noise robustness, iPhone Safari speed and memory remain REQUIRES TEST.
- Framewise argmax is not a full transcript-generating ASR decoder and not transcript forced alignment. Charsiu's full alignment path uses a transcript/G2P and DTW.
- Not validated for singing; a separate singing model path is required.

## License and attribution
The candidate model family is marked MIT in its model card and derives from Charsiu (MIT). Preserve upstream attribution and inspect bundled vocabulary/G2P asset notices before redistribution.

## Cost / privacy
CPU/WASM inference. Model download is from a public HTTPS host and downloads the model to the client; user audio is not uploaded. No paid API, CUDA, Supabase, secrets, agent roles, workflow changes or existing UI changes.

## Rollback
Close PR #182 or revert its commits. This branch is stacked on DH-24.
