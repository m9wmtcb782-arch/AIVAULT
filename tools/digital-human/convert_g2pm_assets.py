#!/usr/bin/env python3
"""Convert pinned official g2pM pickle assets to JSON without unrestricted unpickling."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
import pickle
import pickletools
import tempfile
from pathlib import Path
from typing import Any

import numpy as np

UPSTREAM_REVISION = "170526efad0a3ef9b55a9ad4579f73218f9be06c"
SOURCE = {
    "char2idx.pkl": ("6a13d290353ebcec0950ecd6c5c2d7579177f0d1", 85262),
    "class2idx.pkl": ("336e8a419d8d86e9df33d8780834ecb0818d15de", 14000),
    "digest_cedict.pkl": ("7a5e07fd35f556ab037335d3fd6c32555f66f1d8", 379072),
    "np_ckpt.pkl": ("ea8198781ee8c6dc589720fcd7048729a41def43", 1607180),
}
TENSOR_KEYS = (
    "embedding.weight",
    "lstm.weight_ih_l0", "lstm.weight_hh_l0", "lstm.bias_ih_l0", "lstm.bias_hh_l0",
    "lstm.weight_ih_l0_reverse", "lstm.weight_hh_l0_reverse",
    "lstm.bias_ih_l0_reverse", "lstm.bias_hh_l0_reverse",
    "logit_layer.0.weight", "logit_layer.0.bias",
    "logit_layer.2.weight", "logit_layer.2.bias",
)
# NumPy 2 exposes the implementation as np._core; NumPy 1.x uses np.core.
# Resolve once, then accept both historical pickle module paths without invoking
# the deprecated np.core alias on NumPy 2.
try:
    _NUMPY_MULTIARRAY = np._core.multiarray
except AttributeError:
    _NUMPY_MULTIARRAY = np.core.multiarray

SAFE_GLOBALS = {
    ("numpy", "ndarray"): np.ndarray,
    ("numpy", "dtype"): np.dtype,
    ("numpy.core.multiarray", "_reconstruct"): _NUMPY_MULTIARRAY._reconstruct,
    ("numpy.core.multiarray", "scalar"): _NUMPY_MULTIARRAY.scalar,
    ("numpy._core.multiarray", "_reconstruct"): _NUMPY_MULTIARRAY._reconstruct,
    ("numpy._core.multiarray", "scalar"): _NUMPY_MULTIARRAY.scalar,
}

class RestrictedNumpyUnpickler(pickle.Unpickler):
    def find_class(self, module: str, name: str):
        try:
            return SAFE_GLOBALS[(module, name)]
        except KeyError as exc:
            raise pickle.UnpicklingError(f"blocked pickle global: {module}.{name}") from exc

def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def safe_load_pickle(data: bytes) -> Any:
    forbidden = {"PERSID", "BINPERSID", "EXT1", "EXT2", "EXT4", "INST", "OBJ", "NEWOBJ_EX"}
    for opcode, _arg, _pos in pickletools.genops(data):
        if opcode.name in forbidden:
            raise pickle.UnpicklingError(f"blocked pickle opcode: {opcode.name}")
    value = RestrictedNumpyUnpickler(__import__("io").BytesIO(data)).load()
    return value

def read_pinned_assets(input_dir: Path):
    source_meta, decoded = {}, {}
    for filename, (expected_blob_sha, expected_size) in SOURCE.items():
        path = input_dir / filename
        data = path.read_bytes()
        if len(data) != expected_size:
            raise ValueError(f"{filename}: byte size mismatch ({len(data)} != {expected_size})")
        actual_blob_sha = git_blob_sha1(data)
        if actual_blob_sha != expected_blob_sha:
            raise ValueError(f"{filename}: pinned Git blob SHA-1 mismatch")
        decoded[filename] = safe_load_pickle(data)
        source_meta[filename] = {
            "bytes": len(data),
            "gitBlobSha1": actual_blob_sha,
            "sha256": hashlib.sha256(data).hexdigest(),
        }
    return decoded, source_meta

def validate_mapping(value, label: str, values_are_int: bool):
    if not isinstance(value, dict) or not value:
        raise ValueError(f"{label} must be a non-empty dict")
    result = {}
    for key, item in value.items():
        if not isinstance(key, str) or not key:
            raise ValueError(f"{label} contains a non-string/empty key")
        if values_are_int:
            if isinstance(item, bool) or not isinstance(item, (int, np.integer)) or int(item) < 0:
                raise ValueError(f"{label}[{key!r}] must be a non-negative integer")
            result[key] = int(item)
        else:
            if not isinstance(item, (list, tuple)) or not item or any(not isinstance(x, str) or not x for x in item):
                raise ValueError(f"{label}[{key!r}] must be a non-empty list of strings")
            result[key] = list(item)
    return result

def validate_contiguous_ids(mapping, label: str):
    values = list(mapping.values())
    unique = set(values)
    if len(unique) != len(values) or unique != set(range(len(values))):
        raise ValueError(f"{label} IDs must be unique and contiguous from zero")
    return unique

def convert_checkpoint(value):
    if not isinstance(value, dict):
        raise ValueError("np_ckpt.pkl must contain a state-dict mapping")
    if set(value) != set(TENSOR_KEYS):
        missing, extra = sorted(set(TENSOR_KEYS)-set(value)), sorted(set(value)-set(TENSOR_KEYS))
        raise ValueError(f"checkpoint key mismatch; missing={missing}; extra={extra}")
    output = {}
    for name in TENSOR_KEYS:
        arr = np.asarray(value[name])
        if arr.dtype.hasobject or arr.dtype.kind not in "fiu" or arr.size == 0:
            raise ValueError(f"unsafe/non-numeric tensor: {name}")
        if not np.isfinite(arr).all():
            raise ValueError(f"non-finite tensor: {name}")
        arr = np.asarray(arr, dtype="<f4", order="C")
        output[name] = {"shape": list(arr.shape), "data": arr.reshape(-1).tolist()}
    return output

def validate_official_checkpoint_shapes(weights, char_count: int, class_count: int):
    # Dimensions measured from the four hash-pinned assets at UPSTREAM_REVISION.
    # The upstream README's published 477,228 count does not match this checkpoint.
    if char_count != 5398 or class_count != 876:
        raise ValueError(f"pinned dictionary dimensions mismatch ({char_count}, {class_count})")
    expected_shapes = {
        "lstm.weight_ih_l0": [128, 64], "lstm.weight_hh_l0": [128, 32],
        "lstm.bias_ih_l0": [128], "lstm.bias_hh_l0": [128],
        "lstm.weight_ih_l0_reverse": [128, 64], "lstm.weight_hh_l0_reverse": [128, 32],
        "lstm.bias_ih_l0_reverse": [128], "lstm.bias_hh_l0_reverse": [128],
        "logit_layer.0.weight": [32, 64], "logit_layer.0.bias": [32],
        "logit_layer.2.weight": [class_count, 32], "logit_layer.2.bias": [class_count],
        "embedding.weight": [char_count, 64],
    }
    for name, shape in expected_shapes.items():
        if weights[name]["shape"] != shape:
            actual = weights[name]["shape"]
            raise ValueError(f"{name}: pinned checkpoint shape mismatch ({actual} != {shape})")
    parameter_count = sum(len(t["data"]) for t in weights.values())
    if parameter_count != 401548:
        raise ValueError(f"pinned checkpoint parameter count mismatch ({parameter_count} != 401548)")
    return parameter_count

def convert(input_dir: Path, output_path: Path):
    decoded, source_meta = read_pinned_assets(input_dir)
    char_to_index = validate_mapping(decoded["char2idx.pkl"], "char2idx", True)
    pronunciation_to_class = validate_mapping(decoded["class2idx.pkl"], "class2idx", True)
    cedict = validate_mapping(decoded["digest_cedict.pkl"], "digest_cedict", False)
    validate_contiguous_ids(char_to_index, "char2idx")
    class_ids = validate_contiguous_ids(pronunciation_to_class, "class2idx")
    for token in ("<UNK>", "시", "끝"):
        if token not in char_to_index:
            raise ValueError(f"char2idx missing upstream special token {token!r}")
    weights = convert_checkpoint(decoded["np_ckpt.pkl"])
    validate_official_checkpoint_shapes(weights, len(char_to_index), len(pronunciation_to_class))
    result = {
        "schemaVersion": 1,
        "upstream": {
            "repository": "https://github.com/kakaobrain/g2pm",
            "revision": UPSTREAM_REVISION,
            "license": "Apache-2.0",
            "notice": "Converted locally by AIVAULT; upstream source and model attribution must be retained.",
        },
        "sourceFiles": source_meta,
        "assets": {
            "charToIndex": char_to_index,
            "pronunciationToClass": pronunciation_to_class,
            "cedict": cedict,
            "specialTokens": {"unk": "<UNK>", "bos": "시", "eos": "끝"},
        },
        "weights": weights,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=output_path.name + ".", suffix=".tmp", dir=output_path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(result, handle, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        os.replace(tmp_name, output_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except FileNotFoundError:
            pass
        raise
    print(json.dumps({"output": str(output_path), "sourceFiles": source_meta, "tensorCount": len(weights)}, ensure_ascii=False))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True, type=Path, help="Directory containing the four upstream .pkl files")
    parser.add_argument("--output", required=True, type=Path, help="Destination JSON file")
    args = parser.parse_args()
    convert(args.input_dir, args.output)

if __name__ == "__main__":
    main()
