# AIVAULT Translator — iPhone Safari / zero-download validation plan

Status: PLAN ONLY — no device test has been performed.

Scope:
- First-base repository only: `m9wmtcb782-arch/AIVAULT`
- PR: #549, branch `feature/translator-voice-adapters`
- No merge, deployment, Supabase, Gateway, Secrets, RLS, or second-base changes.
- The existing `.github/workflows/install-darkstar-avatar.yml` has an isolated, manually selected translator-build job; the existing avatar job remains separate.
- Zero-cost constraint: do not activate billing, paid APIs, trials, or subscriptions.

## Current implementation (source inspection)

- `live-translator.html` creates a recognizer through `AIVAULTVoiceAdapters.createRecognizer()`.
- `translator-adapters.js` uses `window.SpeechRecognition || window.webkitSpeechRecognition`.
- The recognizer is configured with `continuous = false` and `interimResults = true`; the page restarts recognition after each completed turn.
- `processInterpreterUtterance()` translates one final transcript, plays the target-language speech, then flips `interpreterSpeaker` between the two configured languages.
- This is hands-free, alternating, sentence/turn-based interpretation when the browser behaves as expected. It is not simultaneous full-duplex interpretation.
- Language direction is not detected from the audio. The implementation assumes the next utterance belongs to the other language. Repeated consecutive utterances from the same language can therefore be assigned the wrong direction.
- The optional Sherpa/WASM page is a separate local-ASR evaluation path. Its model package is not required by the existing browser SpeechRecognition path.

## Zero-download default

Keep browser SpeechRecognition as the first candidate. Do not fetch or bundle a model automatically. Do not make Sherpa model files a prerequisite for the main translator.

Important caveats:
- Presence of the API does not prove that recognition works on a particular iPhone/iOS/Safari version.
- Browser recognition may depend on vendor-operated network services; it must not be described as guaranteed offline or as having a guaranteed free service level.
- Speech synthesis voice availability and pronunciation vary by device and installed voices.
- Microphone use requires HTTPS and an explicit user gesture.

## iPhone Safari acceptance test

Run on the actual target iPhone in Safari, with the AIVAULT page served over HTTPS. Record iOS version, Safari version, date, and results. Do not record private conversation content.

1. API capability: report whether SpeechRecognition/webkitSpeechRecognition exists. Start and stop recognition from the visible control.
2. Microphone permission: grant permission and confirm the page enters listening state; deny permission and confirm a useful error appears.
3. Traditional Chinese: speak a short non-sensitive test sentence; confirm a final transcript arrives.
4. English: switch the configured direction and speak a short test sentence; confirm a final transcript arrives.
5. Translation: confirm the existing authenticated translation endpoint returns a result; verify whether the result is provider fallback.
6. Speech output: confirm the target-language utterance is audible and uses the expected language/voice.
7. Restart behavior: after playback, confirm recognition restarts without another tap; repeat at least five alternating turns.
8. Same-language consecutive speech: say two separate sentences in the same language. Confirm the current turn-switching assumption fails or succeeds; document this explicitly.
9. Playback echo: confirm synthesized speech is not re-transcribed as the next speaker's utterance.
10. Stability: run for five minutes, note unexpected stops, repeated starts, delays, and permission errors.

## Pass criteria

- Both Chinese and English produce usable final transcripts on the target iPhone.
- Translation succeeds through the existing backend without enabling a paid provider.
- Target-language speech plays and the next listening turn restarts automatically.
- No synthesized output is mistakenly translated as user speech during the test.
- Errors stop safely and are visible; no infinite restart loop.

A pass only validates this specific device/browser/network combination. It does not establish universal iOS Safari support.

## Known product limitation and next engineering decision

The current alternating-turn algorithm does not identify which language a speaker actually used. Before claiming automatic bidirectional language detection, test same-language consecutive utterances and mixed/ambiguous speech. If this is a blocker, evaluate a separate language-identification strategy that is demonstrably zero-cost; do not silently assume that flipping the expected language equals automatic detection.

Only after device results are available should the team decide whether to:
- keep the browser-native recognizer as the default;
- improve interruption, restart, and echo handling; or
- evaluate the optional local Sherpa model as a fallback, with an explicit user-initiated download and measured mobile memory/storage impact.

No test result is marked PASS until it is run on the actual device.


## Isolated Sherpa build through the existing GitHub Actions workflow

The existing workflow has two independent modes:
- `avatar`: preserves the existing Dark Star digital-human installation behavior.
- `translator-build`: installs the official Emscripten 4.0.23 SDK, runs `scripts/build-sherpa-small-bilingual-wasm.sh`, verifies all five runtime files, and uploads them as a seven-day Actions artifact.

The translator job has read-only repository permissions. It does not commit, push, modify Pages assets, or deploy. The avatar job is explicitly skipped for translator build marker commits.

A push whose commit message contains `[translator-wasm-build]` runs only the translator build job. The workflow also exposes a manual `workflow_dispatch` choice when started from a branch where that workflow version is available. The marker-triggered path is used for feature-branch testing without merging the PR.

Build output remains an Actions artifact and is not automatically copied into `assets/wasm/sherpa-onnx/`. A successful build is not a browser/device acceptance pass. Review the artifact and test runtime loading, recognition quality, peak memory, and iPhone Safari separately before considering any integration or deployment.

No paid APIs, trials, subscriptions, or billing activation are part of this workflow.
