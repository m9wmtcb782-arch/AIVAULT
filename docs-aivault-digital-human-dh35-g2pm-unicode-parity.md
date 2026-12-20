# DH-35 — G2pM Unicode and Tone Compatibility Fix

## Source review
Compared the JavaScript CPU runtime against the official upstream g2pM.py at revision 170526efad0a3ef9b55a9ad4579f73218f9be06c.

## Corrections
1. Python len(str) counts Unicode code points, while JavaScript String.length counts UTF-16 code units. The grouped-output path now uses [...value].length to match upstream behavior for supplementary-plane characters such as emoji.
2. Upstream tone=False removes the final character from each pronunciation unconditionally. The JavaScript runtime previously removed a suffix only when it matched a narrow Pinyin regex. It now follows the upstream rule exactly.

## Tests added
- A supplementary-plane character is preserved as one output unit in grouped and charSplit modes.
- A supplementary-plane character followed by a polyphonic Chinese character retains the expected unit boundaries.
- Tone=False still removes the final tone marker in normal Pinyin output.

## Verification boundary
Tests are authored but NOT RUN in this environment. The official source implementation was inspected, but real checkpoint parity remains NOT VERIFIED until the pinned assets are downloaded, converted, and compared using DH-32.

No model assets, paid services, CUDA, Supabase, secrets, roles, Actions workflows, existing UI, or second-base files changed.
