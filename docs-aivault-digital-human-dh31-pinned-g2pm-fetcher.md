# DH-31 — Pinned G2pM Asset Fetcher

Downloads only four exact upstream assets from raw.githubusercontent.com at immutable revision 170526efad0a3ef9b55a9ad4579f73218f9be06c.

- Hardcoded allowlist of four filenames, exact Git blob SHA-1 values and byte sizes.
- HTTPS-only and redirects restricted to raw.githubusercontent.com.
- Validates final URL path, exact byte count and Git blob SHA-1 before writing.
- Writes atomically; refuses to overwrite a pre-existing file that does not match the pinned artifact.
- Emits SHA-256 for provenance so the DH-29 offline converter can record it.
- No GitHub API token, secret, paid API, cloud storage, model API, audio upload or Supabase access.

Usage:
`python tools/digital-human/fetch_g2pm_assets.py --output-dir ./g2pm-assets`
Then:
`python tools/digital-human/convert_g2pm_assets.py --input-dir ./g2pm-assets --output ./g2pm-assets.json`

Tests use fake responses and intentionally invalid bytes to prove fail-closed behavior. They do not download real upstream assets. Actual download and conversion remain REQUIRES TEST.