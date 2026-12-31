# AIVAULT Translator — dual-language conversation panes design

Status: DESIGN / NOT IMPLEMENTED / DEVICE TEST REQUIRED
Scope: first-base AIVAULT, PR #549 branch only. No merge, deployment, Supabase, Gateway, Secrets, RLS, workflow, or second-base changes.

## User experience

Show two persistent conversation panes:
- Traditional Chinese (Taiwan): incoming recognized speech and translated reply.
- English: incoming recognized speech and translated reply.

Each utterance becomes one conversation event with:
- detected source language;
- original transcript;
- translated text;
- playback language;
- sequence number and timestamp;
- processing state (listening / recognized / translating / speaking / complete / error).

Both panes are views over one ordered conversation timeline, not two independent translators. The UI must never independently trigger duplicate translations or TTS for the same event.

## Conversation controller

One controller owns the shared microphone/recognition lifecycle, event queue, translation requests, and speech playback.

1. Capture a speech utterance and wait for a final transcript / endpoint.
2. Determine whether the transcript is Chinese or English.
3. Reject low-confidence or ambiguous results for confirmation instead of silently guessing.
4. Append one event to the shared ordered queue.
5. Translate to the opposite language using the existing AIVAULT translation endpoint.
6. Play the translation once, in the target language.
7. Resume listening after playback, with echo suppression / playback guard.
8. Preserve sequence order. If another utterance arrives while translating or speaking, queue it; do not let two TTS outputs overlap.

## Important technical constraint: two visual panes do not imply two simultaneous recognizers

The current Web Speech adapter uses one SpeechRecognition instance with a configured `lang`. The API does not provide a portable guarantee that two independent SpeechRecognition instances can listen to the same microphone concurrently on iOS Safari. Concurrent instances may fail, compete, or behave differently across browser versions. This must be tested before choosing that implementation.

Recommended prototype order:

### A. First prototype — one recognizer, two panes, transcript-based language detection

- Keep a single browser-native recognizer to avoid concurrent microphone sessions.
- Start with the currently selected language pair (zh-TW and en-GB / en-US).
- Detect Chinese vs English from each final transcript. For this pair, script/character composition can provide a cheap deterministic first-pass signal; ambiguous, short, numeric, or mixed-language utterances need a low-confidence state.
- Use AI only as an optional adjudicator when a verified zero-cost route is available. Do not send audio or transcript to a paid model, and do not enable billing.
- Do not toggle expected source language blindly after every turn. Determine direction per utterance.
- Limitations: the recognizer still has a configured language. Recognition quality for the opposite language while configured to the first language may be poor. A successful text-language classifier cannot recover words the recognizer failed to hear.

### B. Second prototype — concurrent recognizers only if Safari proves it works

- Test two SpeechRecognition instances (one zh-TW, one en-US/en-GB) against the same device, with one shared event arbiter.
- Measure whether both can start, whether both return transcripts, duplicate transcript rate, false positives, battery/network impact, and whether the API terminates one when the other starts.
- Never ship concurrent recognition based solely on desktop Chrome tests. Require target iPhone Safari evidence.
- If two recognizers produce competing hypotheses, compare confidence where available and deduplicate by time/text. Do not treat browser confidence as calibrated probability.

### C. Optional local ASR fallback

Sherpa-ONNX can provide a local audio-input path but requires model assets and mobile-memory testing. It remains optional and must not auto-download. No model should be bundled or fetched until storage, memory, license, and iPhone performance are measured.

## AI judgement policy

Use the cheapest reliable signal first:
1. Transcript language heuristics for zh/en.
2. Recognizer language metadata / confidence if actually exposed by the browser.
3. Optional existing Gateway adjudication only if a provider is confirmed zero-cost and allowed by current policy.

The AI must classify each utterance independently, not assume the next speaker alternates. It should return a strict small result: source language, target language, confidence, and reason code. On low confidence, hold playback and ask for a repeat or manual direction selection.

The existing translation endpoint remains the only translation path in this prototype. Do not route to Gemini Live Translate or any paid real-time model.

## Test matrix before implementation is considered successful

- Chinese → English, English → Chinese.
- Chinese twice in a row; English twice in a row.
- Speakers alternate normally.
- Short utterances, names, numbers, mixed Chinese/English, silence, background noise.
- Both panes show the correct original and translated text, with stable sequence order.
- Exactly one translation and one TTS playback per accepted utterance.
- Playback audio is not re-ingested as a new utterance.
- Interruptions and queued utterances do not reorder or overlap speech.
- iPhone Safari concurrent-recognizer test is mandatory before choosing option B.

## Acceptance boundary

This design does not claim simultaneous full-duplex translation. Initial target is natural, automatic turn-taking with per-utterance language direction detection and a single ordered reply queue. True simultaneous multi-speaker interpretation, speaker diarization, and interruption handling are later stages.

No browser/device tests have been run as part of this design document.