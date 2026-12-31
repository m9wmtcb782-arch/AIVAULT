# AIVAULT Translator — Small Bilingual ASR Model Assessment

Status: RESEARCHED / BUILD NOT VERIFIED

## Candidate

- Model: `sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16`
- Languages: Chinese + English.
- Upstream documentation describes it as a small streaming model.
- Upstream model card for its source model declares Apache-2.0.
- Upstream model package listing reports approximately 158 MB when all ONNX variants are included.

## Recommended compact model payload

The upstream small-model documentation lists the following approximate files:

| File | Approximate size | Selected? |
|---|---:|---|
| encoder-epoch-99-avg-1.int8.onnx | 41 MB | Yes |
| decoder-epoch-99-avg-1.onnx | 14 MB | Yes — upstream's INT8 example also uses the non-INT8 decoder |
| joiner-epoch-99-avg-1.int8.onnx | 3.1 MB | Yes |
| bpe.model | 240 KB | Yes |
| tokens.txt | 55 KB | Yes |

The selected model payload is approximately 58.4 MB before WASM runtime overhead and packaging. The INT8 decoder is about 3.4 MB, but upstream's documented INT8 command uses the non-INT8 decoder; do not use the smaller decoder unless a separate test confirms compatibility and accuracy. The full archive includes FP32 variants, alternate chunk-size folders (64 and 96), and test audio. The final WASM .data size and peak memory remain unmeasured.

## WASM compatibility findings

- Sherpa-ONNX's documented WASM ASR build accepts model assets in `wasm/asr/assets`, preloads that directory into the WASM virtual filesystem, and emits JS, WASM, and DATA artifacts.
- The documented transducer build uses the conventional virtual paths `./encoder.onnx`, `./decoder.onnx`, `./joiner.onnx`, and `./tokens.txt`. For the small BPE model, include `bpe.model` in the preloaded assets directory as well, and point `bpeVocab` to `./bpe.model`.
- The small bilingual model uses BPE tokenization. The browser wrapper's default configuration currently sets `modelingUnit: 'cjkchar'` and an empty BPE vocabulary path. Therefore the default wrapper configuration must NOT be assumed correct for this model.
- The upstream browser wrapper accepts a complete recognizer config. Its source confirms the relevant fields are modelType, modelingUnit, and bpeVocab; the upstream model uses a BPE vocabulary. AIVAULT now supplies modelType: zipformer, modelingUnit: bpe, and bpeVocab: ./bpe.model, alongside the standard transducer paths. A mocked adapter test confirms that this exact config is passed to the wrapper. This does NOT yet prove that the small model loads or recognizes speech in a compiled WASM build.
- The standard upstream WASM build guide documents the larger bilingual model, not a ready-made small-model WASM package. Small-model WASM compatibility is therefore NOT VERIFIED.

## Licensing

The Hugging Face source model card declares Apache-2.0. Before distribution, preserve the upstream license/attribution and verify that the exact downloaded ONNX release archive corresponds to that model revision. Do not infer license solely from the Sherpa-ONNX runtime license.

## Reproducible build path

AIVAULT now contains `scripts/build-sherpa-small-bilingual-wasm.sh`. It:
- pins the Sherpa-ONNX source to commit `22dbc2a3728837a5880203d713cdfa122dd39f75`;
- downloads the official small bilingual model release archive;
- stages the INT8 encoder + joiner, non-INT8 decoder, tokens, and BPE vocabulary;
- runs the upstream `build-wasm-simd-asr.sh`;
- copies generated JS/WASM/DATA assets to a temporary output directory outside the repository.

Prerequisite: Emscripten 4.0.23 must be installed and activated. The upstream build config currently allocates 512 MB initial WASM memory. This may be a significant mobile-browser constraint and is not yet tuned.

The current execution environment has CMake and Node.js but no `emcc`; therefore the build script has NOT been run and no WASM binaries have been generated.

## Decision

Use this small bilingual model as the next build candidate, not as a production-ready asset yet.

Do not:
- commit the full model archive or the ~158 MB unfiltered package to the AIVAULT repository;
- enable paid services or billing;
- download models automatically in the user-facing page;
- claim iPhone Safari support before a real-device test.

Next validation steps:
1. Activate Emscripten 4.0.23, then run `bash scripts/build-sherpa-small-bilingual-wasm.sh` on a machine with Git, curl, CMake, and Make.
2. Load the resulting package in the ASR test page; confirm the bpe.model virtual path and recognizer initialization.
3. Measure final `.data` size and peak memory, including the 512 MB initial WASM memory allocation.
4. Run Chinese and English audio tests, then test on iPhone Safari.
5. Only then decide whether to host the model separately from the Pages source tree.

## Upstream references

- Model documentation: https://k2-fsa.github.io/sherpa/onnx/pretrained_models/online-transducer/zipformer-transducer-models.html
- WASM build guide: https://k2-fsa.github.io/sherpa/onnx/wasm/build.html
- WASM asset layout: https://github.com/k2-fsa/sherpa-onnx/blob/master/wasm/asr/assets/README.md
- Source model card and license: https://huggingface.co/csukuangfj/k2fsa-zipformer-bilingual-zh-en-t
