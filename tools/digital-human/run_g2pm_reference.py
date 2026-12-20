#!/usr/bin/env python3
"""Run the pinned upstream G2pM implementation as a local parity oracle.

The upstream implementation uses unrestricted pickle.load(). Verify the exact
source and all four data files before importing it, so untrusted replacements
cannot reach pickle deserialization through this helper.
"""
from __future__ import annotations
import argparse
import hashlib
import importlib.util
import json
import tempfile
from pathlib import Path

REVISION = "170526efad0a3ef9b55a9ad4579f73218f9be06c"
PINNED_SOURCE = ("g2pM.py", "30f71c4bcb62d9ffef80fb598cce942faea682d9", 9064)
PINNED_ASSETS = {
    "char2idx.pkl": ("6a13d290353ebcec0950ecd6c5c2d7579177f0d1", 85262),
    "class2idx.pkl": ("336e8a419d8d86e9df33d8780834ecb0818d15de", 14000),
    "digest_cedict.pkl": ("7a5e07fd35f556ab037335d3fd6c32555f66f1d8", 379072),
    "np_ckpt.pkl": ("ea8198781ee8c6dc589720fcd7048729a41def43", 1607180),
}

def git_blob_sha1(data: bytes) -> str:
    return hashlib.sha1(b"blob " + str(len(data)).encode() + b"\0" + data).hexdigest()

def stage_verified_package(package_dir: Path, staging_dir: Path):
    """Read each source once, verify those exact bytes, then stage them privately.

    The oracle imports and pickle.load() calls operate only on this private
    snapshot, eliminating verify-then-reopen races against the input directory.
    """
    staging_dir.mkdir(parents=True, exist_ok=True)
    source_name, source_sha, source_size = PINNED_SOURCE
    source_path = package_dir / source_name
    if not source_path.is_file():
        raise SystemExit("package-dir must contain the pinned official g2pM.py")
    source_data = source_path.read_bytes()
    if len(source_data) != source_size or git_blob_sha1(source_data) != source_sha:
        raise SystemExit("g2pM.py does not match the pinned upstream source; refusing unsafe oracle import")
    (staging_dir / source_name).write_bytes(source_data)

    verified = {}
    for filename, (expected_sha, expected_size) in PINNED_ASSETS.items():
        path = package_dir / filename
        if not path.is_file():
            raise SystemExit(f"missing pinned upstream asset: {filename}")
        data = path.read_bytes()
        actual_sha = git_blob_sha1(data)
        if len(data) != expected_size or actual_sha != expected_sha:
            raise SystemExit(f"{filename} does not match the pinned upstream asset; refusing unsafe pickle.load()")
        # Stage the exact bytes that were hashed; never reopen the untrusted source path.
        (staging_dir / filename).write_bytes(data)
        verified[filename] = {"bytes": len(data), "gitBlobSha1": actual_sha,
                              "sha256": hashlib.sha256(data).hexdigest()}
    return {"source": {"bytes": len(source_data), "gitBlobSha1": source_sha},
            "assets": verified}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--package-dir", required=True, type=Path)
    parser.add_argument("--input", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
        package_dir = args.package_dir.resolve()
        with tempfile.TemporaryDirectory(prefix="aivault-g2pm-oracle-") as staged:
            staged_dir = Path(staged)
            provenance = stage_verified_package(package_dir, staged_dir)
            source_path = staged_dir / PINNED_SOURCE[0]
            spec = importlib.util.spec_from_file_location("_aivault_pinned_g2pm_oracle", source_path)
            if spec is None or spec.loader is None:
                raise SystemExit("unable to load the verified pinned oracle source")
            oracle = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(oracle)
            G2pM = oracle.G2pM
            model = G2pM()
            request = json.loads(args.input.read_text(encoding="utf-8"))
            cases = request.get("cases")
            if cases is None:
                texts = request.get("texts")
                if not isinstance(texts, list) or not texts or any(not isinstance(x, str) for x in texts):
                    raise SystemExit("texts must be a non-empty string array")
                cases = [{"text": s, "tone": request.get("tone", True),
                          "charSplit": request.get("charSplit", True)} for s in texts]
            if not isinstance(cases, list) or not cases:
                raise SystemExit("cases must be a non-empty array")
            rows = []
            for case in cases:
                if not isinstance(case, dict) or not isinstance(case.get("text"), str):
                    raise SystemExit("each case needs text")
                tone = case.get("tone", True)
                char_split = case.get("charSplit", True)
                if not isinstance(tone, bool) or not isinstance(char_split, bool):
                    raise SystemExit("tone and charSplit must be booleans")
                rows.append({"text": case["text"], "tone": tone, "charSplit": char_split,
                             "output": model(case["text"], tone=tone, char_split=char_split)})
            result = {"schemaVersion": 1, "upstreamRevision": REVISION,
                      "upstreamProvenance": provenance, "results": rows}
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\\n", encoding="utf-8")
            print(json.dumps({"status": "generated", "cases": len(rows),
                              "output": str(args.output), "verifiedPinnedAssets": len(provenance["assets"])},
                             ensure_ascii=False))


if __name__ == "__main__":
    main()
