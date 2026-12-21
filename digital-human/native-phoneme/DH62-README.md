# DH-62 — Audio-clocked Dark Star lip-sync playback

## What this adds
- Adapts a DH-20 `aivault-phoneme-viseme-v1` timeline into a DH-18 animation clip.
- Samples the clip using timeline-relative audio seconds.
- Applies sampled viseme weights to the inspected Dark Star head and lower-teeth morph target dictionaries through DH-60.
- Checks source-audio SHA-256 provenance when both the timeline and playback session provide it.
- Converts `AudioContext.currentTime` to timeline-relative time. The browser lab schedules audio with `AudioBufferSourceNode.start(when)` and uses the same AudioContext timebase for visual sampling.
- Keeps the runtime page isolated from production character rendering.

## Test page
`digital-human/dh62-audio-synced-lipsync-lab.html`
- Loads the AIVAULT-owned Dark Star GLB.
- Accepts a local audio file and a human-reviewed phoneme timing JSON.
- Computes the local audio SHA-256 in the browser.
- Decodes audio locally, builds a DH-20 viseme timeline, binds the hash, and plays the audio while updating the real model's morph weights.
- No audio or image upload endpoint is used.

## Important limitations
- This does not perform ASR, lyric recognition, phoneme recognition, or forced alignment. The phoneme symbols and their start/end times must already be supplied and reviewed.
- Audio playback and morph sampling are clocked from Web Audio; visual changes are still displayed on browser repaint frames.
- The DH-20 Mandarin/IPA/ARPABET rule map is a mapping layer, not a trained singing phoneme recognizer.
- The morph target semantic/visual quality still needs human review.
- Actual browser GLB load, CDN/WASM availability, audio codec support, and iPhone Safari are REQUIRES TEST.
- Local Node tests: 8/8 passed against local source snapshots of DH-18 animation sampling, DH-59 morph binding, DH-60 Dark Star mapping, and synthetic mesh dictionaries populated with the inspected target names. This is not a browser/GLB render test.

## Sources
- MDN BaseAudioContext.currentTime: https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/currentTime
- MDN AudioBufferSourceNode.start: https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start
- MDN requestAnimationFrame: https://developer.mozilla.org/en-US/docs/Web/API/Window/requestAnimationFrame

No production renderer, backend, Supabase, existing roles, paid APIs, or GitHub Actions workflows changed.
