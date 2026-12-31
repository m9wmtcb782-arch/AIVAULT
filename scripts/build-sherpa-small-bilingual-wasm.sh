#!/usr/bin/env bash
set -euo pipefail

# Build a compact Chinese-English Sherpa-ONNX WASM ASR package.
# This script downloads upstream source and the official model release.
# It does not upload binaries or modify the AIVAULT repository's model assets.

CREATED_WORK_DIR=0
if [[ -z "${WORK_DIR:-}" ]]; then
  WORK_DIR="$(mktemp -d)"
  CREATED_WORK_DIR=1
fi
OUTPUT_DIR="${OUTPUT_DIR:-${TMPDIR:-/tmp}/aivault-sherpa-small-zh-en}"
OUTPUT_STAGING_DIR="${OUTPUT_DIR}.staging.$$"
SHERPA_COMMIT="22dbc2a3728837a5880203d713cdfa122dd39f75"
MODEL_NAME="sherpa-onnx-streaming-zipformer-small-bilingual-zh-en-2023-02-16"
MODEL_URL="https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL_NAME}.tar.bz2"

cleanup() {
  rm -rf "$OUTPUT_STAGING_DIR"
  if [[ "$CREATED_WORK_DIR" == "1" && "${KEEP_WORK_DIR:-0}" != "1" ]]; then
    rm -rf "$WORK_DIR"
  elif [[ "$CREATED_WORK_DIR" == "1" || "${KEEP_WORK_DIR:-0}" == "1" ]]; then
    echo "Keeping build work directory: $WORK_DIR"
  fi
}
trap cleanup EXIT

for command_name in git curl tar cmake make emcc; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "BLOCKED: required command not found: $command_name" >&2
    if [[ "$command_name" == "emcc" ]]; then
      echo "Install and activate Emscripten 4.0.23 before running this script." >&2
    fi
    exit 2
  fi
done

if ! emcc --version 2>&1 | grep -Fq "4.0.23"; then
  echo "BLOCKED: this pinned build requires the verified Emscripten 4.0.23 toolchain." >&2
  emcc --version >&2 || true
  exit 2
fi

if [[ -e "$OUTPUT_DIR" || -e "$OUTPUT_STAGING_DIR" ]]; then
  echo "BLOCKED: output path already exists; choose a new OUTPUT_DIR: $OUTPUT_DIR" >&2
  exit 2
fi
mkdir -p "$WORK_DIR"
SHERPA_DIR="$WORK_DIR/sherpa-onnx"
ARCHIVE="$WORK_DIR/${MODEL_NAME}.tar.bz2"
MODEL_DIR="$WORK_DIR/${MODEL_NAME}"

echo "[1/5] Checkout pinned sherpa-onnx source: $SHERPA_COMMIT"
git clone --filter=blob:none --no-checkout https://github.com/k2-fsa/sherpa-onnx.git "$SHERPA_DIR"
git -C "$SHERPA_DIR" checkout --detach "$SHERPA_COMMIT"

echo "[2/5] Download official small bilingual model archive"
curl -fL --retry 3 "$MODEL_URL" -o "$ARCHIVE"
tar -xjf "$ARCHIVE" -C "$WORK_DIR"

echo "[3/5] Stage compact model files for upstream WASM build"
ASSET_DIR="$SHERPA_DIR/wasm/asr/assets"
if [[ ! -d "$ASSET_DIR" ]]; then
  echo "BLOCKED: upstream WASM asset directory is missing: $ASSET_DIR" >&2
  exit 2
fi
cp "$MODEL_DIR/encoder-epoch-99-avg-1.int8.onnx" "$ASSET_DIR/encoder.onnx"
# Upstream's documented INT8 inference command uses the non-INT8 decoder.
cp "$MODEL_DIR/decoder-epoch-99-avg-1.onnx" "$ASSET_DIR/decoder.onnx"
cp "$MODEL_DIR/joiner-epoch-99-avg-1.int8.onnx" "$ASSET_DIR/joiner.onnx"
cp "$MODEL_DIR/tokens.txt" "$ASSET_DIR/tokens.txt"
# The upstream WASM CMake config preloads the entire assets directory into the virtual FS.
cp "$MODEL_DIR/bpe.model" "$ASSET_DIR/bpe.model"

echo "[4/5] Compile the WASM runtime (upstream build uses 512 MB initial memory)"
(
  cd "$SHERPA_DIR"
  ./build-wasm-simd-asr.sh
)

echo "[5/5] Validate and stage generated runtime package outside the repository"
BUILT_DIR="$SHERPA_DIR/build-wasm-simd-asr/install/bin/wasm/asr"
# Upstream CMake installs only the generated Emscripten JS/WASM/DATA trio.
# These two JavaScript API wrappers are source files and must be staged separately.
cp "$SHERPA_DIR/wasm/asr/sherpa-onnx-online-stream.js" "$BUILT_DIR/sherpa-onnx-online-stream.js"
cp "$SHERPA_DIR/wasm/asr/sherpa-onnx-asr.js" "$BUILT_DIR/sherpa-onnx-asr.js"
required_files=(
  "sherpa-onnx-online-stream.js"
  "sherpa-onnx-asr.js"
  "sherpa-onnx-wasm-main-asr.js"
  "sherpa-onnx-wasm-main-asr.wasm"
  "sherpa-onnx-wasm-main-asr.data"
)
for file_name in "${required_files[@]}"; do
  if [[ ! -s "$BUILT_DIR/$file_name" ]]; then
    echo "BLOCKED: expected upstream build artifact is missing or empty: $BUILT_DIR/$file_name" >&2
    exit 3
  fi
done

mkdir -p "$OUTPUT_STAGING_DIR"
cp "$BUILT_DIR"/* "$OUTPUT_STAGING_DIR"/
mv "$OUTPUT_STAGING_DIR" "$OUTPUT_DIR"
(
  cd "$OUTPUT_DIR"
  ls -lh
)

echo
echo "BUILD OUTPUT: $OUTPUT_DIR"
echo "NOT VERIFIED: browser loading, recognition accuracy, peak memory, and iPhone Safari."
echo "Do not copy this package into AIVAULT Pages until those tests pass."
