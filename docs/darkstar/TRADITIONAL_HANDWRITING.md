# Dark Star Traditional Chinese stroke generation

## What is connected

`darkstar-traditional-handwriting.js` loads one JSON record per Han character from the pinned `hanzi-writer-data@2.0.1` CDN package. It reads the `medians` arrays (stroke centreline points), converts them into SVG path data, and passes the paths to `DarkStarHandwriting`.

When a `DarkStarLesson.play({blocks:[{type:'text', text:'...'}]})` block has no supplied `strokes`, the teaching engine generates the available Han character paths before starting speech and then animates the strokes alongside Traditional Chinese speech. `formula` blocks use the same Han character path conversion; characters absent from the dataset are reported, not replaced with typed text.

## Important limitations

- This is stroke-order centreline animation based on a standardized character dataset, not a model that invents a person's unique handwriting style.
- It does not currently synthesize digits, Latin letters, mathematical operators, or arbitrary diagrams. Missing glyphs are reported.
- It does not decide what an answer should say. Dark Star's reasoning layer must provide the lesson text/blocks.
- Character JSON is fetched from jsDelivr. First use requires network access; browser cache may help subsequent loads. No paid API is used.
- The median lines are derived from the Make Me a Hanzi / Arphic data. Their appearance is standardized; do not describe them as a human's spontaneous handwriting.

## Test

On the Tianheng page, use **中文字形測試** to write a sample phrase onto the transparent SVG overlay. The test does not capture the underlying Tianheng data page. A successful status reports character and stroke counts; missing glyphs or network failures are shown explicitly.

## Source and licensing

- Data package: https://www.jsdelivr.com/package/npm/hanzi-writer-data
- Data explorer and format: https://chanind.github.io/hanzi-writer-data/
- Hanzi Writer data repository: https://github.com/chanind/hanzi-writer-data
- The dataset is distributed under the Arphic Public License (`ARPHICPL.TXT` in the upstream repository). The Hanzi Writer JavaScript library has a separate MIT license; do not confuse the two.
