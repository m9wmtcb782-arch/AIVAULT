# Dark Star Traditional Chinese, numeric and mathematical handwriting

## Connected glyph families

- **Traditional Chinese characters:** one JSON record per Han character from the pinned `hanzi-writer-data@2.0.1` package. The writer reads the `medians` arrays (stroke centreline points), converts them into SVG paths, and animates the pen strokes.
- **Digits:** original AIVAULT SVG pen paths for 0–9 and fullwidth ０–９.
- **Mathematical symbols:** original AIVAULT SVG pen paths for +, −, ×, ÷, =, ≠, <, >, ≤, ≥, ±, %, /, parentheses/brackets, √, π, ∞, ≈, ∴, ∵, ^, underscore, colon, semicolon, exclamation, question mark and decimal point. Fullwidth +, minus, equals, comparison signs, percent, slash and brackets are normalized.
- Each path is a pen centreline and is drawn as an SVG path, not as a text node, font glyph, canvas text, or a static image.

## Teaching integration

When a `DarkStarLesson.play({blocks:[{type:'text'|'formula', text:'...'}]})` block has no supplied `strokes`, the teaching engine generates the available Han and numeric/math glyph paths before starting speech, then animates the strokes alongside Traditional Chinese speech. Both families share the same baseline, scale, spacing, transparent SVG overlay and clear/erase lifecycle. Unsupported characters are reported rather than replaced by a font.

## Test

On the Tianheng development page, use **中英數與公式手寫測試**. The sample exercises Traditional Chinese, all ten digits, arithmetic/comparison operators, and common math symbols. The separate formula test exercises `\\frac{歲入總額}{歲出總額}＋10^2%` and `2_1＋3^2` through the lesson renderer.
The test writes onto the transparent SVG overlay; it does not capture the underlying Tianheng data page.

## Capability and licensing notes

- Han character strokes are standardized stroke-order centre lines derived from Make Me a Hanzi / Arphic data. They are not an individual's spontaneous handwriting style.
- Numeric and mathematical glyph paths are original AIVAULT-authored teaching paths, intentionally simple blackboard handwriting; they are not a trained personal handwriting model.
- This connects character rendering, not AI reasoning. Dark Star's reasoning layer must still supply the answer and lesson blocks. Arbitrary diagrams still need explicit stroke geometry.
- Han character JSON is fetched from jsDelivr. First use requires network access; no paid API is used.
- Han data is distributed under the Arphic Public License. The original numeric/math paths are AIVAULT-authored. Keep the two license notices distinct.

## Formula composition

The formula renderer additionally recognizes:
- `\\frac{numerator}{denominator}`: writes numerator and denominator on separate baselines, centres them, and draws a fraction bar as a separate pen stroke.
- `base^{exponent}` / `base^2`: writes superscript strokes smaller and raised.
- `base_{index}` / `base_1`: writes subscript strokes smaller and lowered.
- Common TeX aliases such as `\\times`, `\\div`, `\\neq`, `\\leq`, `\\geq`, `\\pm`, `\\pi`, `\\infty`, and `\\sqrt` map to the connected symbol paths.

The Tianheng development page now has a separate **分數與上下標測試** control. It runs two formula lesson blocks through the synchronized teaching engine without speech, so layout can be inspected independently from voice timing. A V8 logic test also generated `\\frac{12}{3}＋10^2＋2_1` as 13 SVG strokes, including one fraction bar and no missing numeric/math glyphs; this is not a browser rendering test.

## Live digital-human transcript bridge

The Dark Star avatar in `aivault-digital-human.html` forwards each received output-transcription chunk to its same-origin parent using `AIVAULT_DARKSTAR_LIVE_TRANSCRIPT_CHUNK`. The Tianheng page accepts messages only from its existing trusted same-origin Dark Star iframe sources, then passes each chunk to `DarkStarLesson.appendLiveText()`. A serialized queue preserves chunk order while the digital-human iframe continues playing its original live PCM audio. On the Live turn-complete event, the handwriting cursor advances to the next line.

The forwarding is gated to the `darkstar` avatar so 曙光's voice transcript is not drawn as 暗星. This uses the Live response's text transcription; it does not synthesize a second voice and does not replace the digital-human's audio playback.

A mocked V8 integration test exercised two transcript chunks, generated 13 SVG pen strokes in order, and received the turn-complete event. **NOT VERIFIED:** actual relay transcription delivery, browser cross-frame messaging, CDN availability, live voice/ink timing, and iPhone Safari behavior.


## Approximate live audio-window timing (v1.4.0)

The digital-human PCM scheduler now records each scheduled audio buffer's approximate wall-clock start and end, derived from the AudioContext playback schedule. When an output-transcription chunk arrives, the iframe forwards the most recent audio window to the Tianheng parent. The parent passes that metadata to the serialized handwriting queue.

If the audio window is still in the future, handwriting waits until its scheduled start. If sufficient playback time remains, stroke duration is adjusted within a bounded range to fit the remaining window. If no recent audio window exists, or the window has already expired by the time the transcript arrives, the renderer labels the chunk as a transcript-arrival fallback rather than claiming synchronization.

**Important limitation:** the relay event does not currently expose word-level audio timestamps or a transcript-to-audio alignment map. This is therefore approximate chunk-window pacing, not phoneme/word-accurate synchronization. Browser/relay timing still requires live testing; no production relay or Supabase code was changed.
