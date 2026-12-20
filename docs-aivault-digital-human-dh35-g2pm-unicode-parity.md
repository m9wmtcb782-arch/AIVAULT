# DH-35 — G2pM Unicode and Tone Compatibility Fix

## Source review
Compared the JavaScript CPU runtime against the official upstream g2pM.py at revision 170526efad0a3ef9b55a9ad4579f73218f9be06c.

## Corrections
1. Python len(str) counts Unicode code points, while JavaScript String.length counts UTF-16 code units. The grouped-output path now counts code points with [...value].length, matching upstream behavior for supplementary-plane characters.
2. Upstream tone=False removes the final character only from CEDICT-backed pronunciation values. Unknown characters and punctuation are returned unchanged. The runtime now applies tone stripping only when the character has one or more dictionary candidates.

## Tests added
- Supplementary-plane characters are preserved as one output unit in grouped and charSplit modes.
- Supplementary-plane characters followed by polyphonic Chinese characters retain the expected unit boundaries.
- tone=False removes the tone suffix from dictionary pronunciations.
- tone=False preserves punctuation and non-dictionary characters.

## Verification boundary
Tests are authored but NOT RUN in this environment. The official source implementation was inspected, but real checkpoint parity remains NOT VERIFIED until the pinned assets are downloaded, converted, and compared using DH-32.

No model assets, paid services, CUDA, Supabase, secrets, roles, Actions workflows, existing UI, or second-base files changed.
