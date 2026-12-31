# AIVAULT Translator — Small Bilingual ASR Model Assessment

Status: RESEARCHED / BUILD NOT VERIFIED

## Candidate

- Model: `sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16`
- Languages: Chinese + English.
- Upstream documentation describes it as a small streaming model.
- Upstream model card for its source model declares Apache-2.0.
- Upstream model package listing reports approximately 158 MB when all ONNX variants are included.

## Minimum INT8 model payload

The upstream model documentation lists these INT8 files:

| File | Approximate size |
|---|---:|
| encoder-epoch-99-avg-1.int8.onnx | 41 MB |
| decoder-epoch-99-avg-1.int8.onnx | 3.4 MB |
| joiner-epoch-99-avg-1.int8.onnx | 3.1 MB |
| bpe.model | 240 KB |
| tokens.txt | 55 KB |

The model archive also contains FP32 variants, alternate chunk-size folders (64 and 96), and test audio. These are not assumed necessary for the first INT8 WASM build. Exact minimum package size must be measured after producing the build.

## WASM compatibility findings

- Sherpa-ONNX's documented WASM ASR build accepts model assets in `wasm/asr/assets`, preloads that directory into the WASM virtual filesystem, and emits JS, WASM, and DATA artifacts.
- The documented transducer build uses the conventional virtual paths `./encoder.onnx`, `./decoder.onnx`, `./joiner.onnx`, and `./tokens.txt`.
- The small bilingual model uses BPE tokenization. The browser wrapper's default configuration currently sets `modelingUnit: 'cjkchar'` and an empty BPE vocabulary path. Therefore the default wrapper configuration must NOT be assumed correct for this model.
- The upstream browser wrapper accepts a complete recognizer config. Its source confirms the relevant fields are modelType, modelingUnit, and bpeVocab; the upstream model uses a BPE vocabulary. AIVAULT now supplies modelType: zipformer, modelingUnit: bpe, and bpeVocab: ./bpe.model, alongside the standard transducer paths. A mocked adapter test confirms that this exact config is passed to the wrapper. This does NOT yet prove that the small model loads or recognizes speech in a compiled WASM build.
- The standard upstream WASM build guide documents the larger bilingual model, not a ready-made small-model WASM package. Small-model WASM compatibility is therefore NOT VERIFIED.

## Licensing

The Hugging Face source model card declares Apache-2.0. Before distribution, preserve the upstream license/attribution and verify that the exact downloaded ONNX release archive corresponds to that model revision. Do not infer license solely from the Sherpa-ONNX runtime license.

## Decision

Use this small bilingual model as the next build candidate, not as a production-ready asset yet.

Do not:
- commit the full model archive or the ~158 MB unfiltered package to the AIVAULT repository;
- enable paid services or billing;
- download models automatically in the user-facing page;
- claim iPhone Safari support before a real-device test.

Next validation steps:
1. Build an isolated WASM package using only the INT8 encoder/decoder/joiner, BPE vocabulary, and tokens.
2. Confirm the custom BPE recognizer config with upstream source/API.
3. Build and load the custom small-model WASM package; confirm the bpe.model virtual path and recognizer initialization.
4. Measure final `.data` size and peak memory.
5. Run Chinese and English audio tests, then test on iPhone Safari.
6. Only then decide whether to host the model separately from the Pages source tree.

## Upstream references

- Model documentation: https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html
- WASM build guide: https://k2-fsa.github.io/sherpa/onnx/wasm/build.html
- WASM asset layout: https://github.com/k2-fsa/sherpa-onnx/blob/master/wasm/asr/assets/README.md
- Source model card and license: https://huggingface.co/csukuangfj/k2fsa-zipformer-bilingual-zh-en-t
