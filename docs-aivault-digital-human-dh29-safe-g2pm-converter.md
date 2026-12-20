# DH-29 — Safe G2pM Asset Converter

## Purpose
Convert the exact upstream g2pM pickle files into a JSON manifest consumable by DH-28's CPU runtime. The converter is offline and never downloads model assets.

## Pinned upstream source
Repository: https://github.com/kakaobrain/g2pm
Revision: 170526efad0a3ef9b55a9ad4579f73218f9be06c
License: Apache-2.0

Required files and pinned Git blob SHA-1 / byte size:
- char2idx.pkl — 6a13d290353ebcec0950ecd6c5c2d7579177f0d1 / 85,262 bytes
- class2idx.pkl — 336e8a419d8d86e9df33d8780834ecb0818d15de / 14,000 bytes
- digest_cedict.pkl — 7a5e07fd35f556ab037335d3fd6c32555f66f1d8 / 379,072 bytes
- np_ckpt.pkl — ea8198781ee8c6dc589720fcd7048729a41def43 / 1,607,180 bytes

The converter verifies each Git blob identity before deserialization, rejects dangerous pickle opcodes, and uses an allowlisted NumPy-only unpickler. It validates dictionary structures and exact tensor keys, converts numeric tensors to little-endian float32, records source SHA-256 values, and writes the result atomically.

## Usage
Download the four files from the pinned upstream revision into a local directory, then run:
`python tools/digital-human/convert_g2pm_assets.py --input-dir /path/to/g2pm-assets --output /path/to/g2pm-assets.json`

The generated JSON is a local build artifact and is not committed to this repository. Do not place private user text or audio in the asset directory.

## Security / verification boundary
The converter is intentionally fail-closed. It does not call unrestricted `pickle.load`, does not allow arbitrary global imports, and does not fetch network content. It has not yet been run against the real upstream pickle files in this environment. The SHA-1 values identify Git blob objects at the pinned source revision; the converter also records SHA-256 for each downloaded file. Real model parity with the official Python implementation remains NOT VERIFIED.

## Tests
Synthetic tests cover allowlisted NumPy pickle loading, blocked globals, Git blob hashing, exact checkpoint keys, and numeric tensor conversion. These do not establish safety or parity for every possible upstream pickle encoding; inspect any rejected opcode/global before extending the allowlist.
