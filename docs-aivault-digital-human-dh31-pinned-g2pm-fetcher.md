# DH-31 — Pinned G2pM Assets and Oracle Source Fetcher

Downloads four exact upstream model assets plus the exact upstream `g2pM.py` oracle source from `raw.githubusercontent.com` at immutable revision `170526efad0a3ef9b55a9ad4579f73218f9be06c`.

- Hardcoded allowlist of five files, exact Git blob SHA-1 values and byte sizes.
- HTTPS-only and redirects restricted to `raw.githubusercontent.com`.
- Validates final URL path, exact byte count and Git blob SHA-1 before writing.
- Writes atomically; refuses to overwrite a pre-existing file that does not match the pinned artifact.
- Emits SHA-256 for provenance so the offline converter and parity harness can record it.
- The downloaded `g2pM.py` and four pickle files share one directory, matching the upstream module's relative asset loading and the DH-32 oracle runner.
- No GitHub API token, secret, paid API, cloud storage, model API, audio upload or Supabase access.

Usage:
`python tools/digital-human/fetch_g2pm_assets.py --output-dir ./g2pm-assets`

Convert the four pickle assets:
`python tools/digital-human/convert_g2pm_assets.py --input-dir ./g2pm-assets --output ./g2pm-assets.json`

Generate the official reference using the same directory:
`python tools/digital-human/run_g2pm_reference.py --package-dir ./g2pm-assets --input ./g2pm-cases.json --output ./g2pm-reference.json`

Tests use fake responses and intentionally invalid bytes to prove fail-closed behavior. They do not download real upstream assets. Actual download, conversion and parity remain REQUIRES TEST.
