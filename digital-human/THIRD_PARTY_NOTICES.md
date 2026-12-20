# Third-party notices — DH-28 Mandarin G2P

## charsiu-js JavaScript G2pM port

The JavaScript inference implementation in `g2pm-js-core.mjs` is adapted from:

- Project: https://github.com/mnaoizy/charsiu-js
- Source file: https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/src/g2pm.ts
- License: MIT
- Copyright: Copyright (c) 2026 charsiu-js contributors.
- The original charsiu forced-alignment project is also MIT, Copyright (c) 2021 jzhu.

MIT License

Copyright (c) 2026 charsiu-js contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## g2pM neural model

- Project: https://github.com/kakaobrain/g2pM
- License: Apache License 2.0.
- Copyright: Kyubyong Park and Seanie Lee.
- The model architecture and checkpoint originate from this project.
- License text: https://github.com/kakaobrain/g2pM/blob/master/LICENSE
- The AIVAULT PR does not copy the original Python pickle checkpoint into the repository. The model weights are fetched from the immutable charsiu-js asset revision and verified by SHA-256.

## CC-CEDICT-derived dictionary

- Dictionary origin: CC-CEDICT / MDBG and its contributors.
- License: Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0).
- Project/license: https://cc-cedict.org/wiki/start
- MDBG source: https://www.mdbg.net/chinese/dictionary?page=cc-cedict
- The dictionary asset is fetched at runtime and is not copied into this repository by this PR. Any future redistribution or adaptation must retain attribution and comply with CC BY-SA 4.0 share-alike requirements.

## charsiu-js asset attribution

The public model asset package has its own notices. See the immutable upstream notice file:
https://github.com/mnaoizy/charsiu-js/blob/5cdd09f6366cf51cfc63f39a2b9978a219882ca2/ATTRIBUTION.md

This notice is specific to DH-28. Re-check every upstream asset's individual license before bundling or redistributing the assets inside AIVAULT.
