# AI Lawyer Live Voice Adapter Contract

Status: DESIGN ONLY — NOT DEPLOYED, NOT ENABLED, PROVIDER PROTOCOL NOT VERIFIED.

## Purpose

Connect the existing AI Lawyer legal-response pipeline to the Dark Star female digital-human renderer without reusing or changing the existing Dark Star general-chat voice service.

The legal reasoning identity remains the AI Lawyer service. The Dark Star asset is presentation only: avatar rendering, visemes, expressions and audio playback.

## Non-negotiable boundaries

- First-base repository only: `m9wmtcb782-arch/AIVAULT`.
- Do not modify the existing `technical-dark-star-live-voice-v2` function, its prompts, roles, secrets, or runtime.
- Do not access or modify the second-base repository.
- No provider key, service-role key, or long-lived credential in browser code.
- Require an authenticated AIVAULT user and an explicit, revocable voice-consent state.
- Do not send confidential case material to public-search endpoints.
- No provider session may be created unless the server-side feature gate is enabled.
- The feature gate is not a billing lock. Deployment/activation is blocked until the actual provider project is verified as eligible for zero-cost use, billing is disabled or otherwise technically prevented, and data-use/privacy terms are accepted.
- Never silently fall back to a paid provider. If the free route is unavailable, report BLOCKED and retain text/browser-TTS fallback.
- Do not persist raw microphone audio by default. Do not log prompts, transcripts, audio, ephemeral credentials, or case facts.

## Proposed first-base endpoint

`POST /functions/v1/ai-lawyer-live-voice`

The endpoint is a new, isolated service. It must not proxy to or mutate the existing Dark Star voice function.

All requests require:
- `Authorization: Bearer <current AIVAULT user JWT>`
- JSON content type
- a supported action

### Actions

1. `create_session`
   - Request: `{ action, locale: "zh-TW", lawyer_id: "dark-star-female", voice_preference: "female", case_id?: string, consent: true }`
   - Response: `{ ok, session_id, expires_at, transport, connection, session_config }`
   - `connection` contains only a short-lived, session-scoped client credential or connection descriptor if the provider's documented protocol requires it. It must never contain a long-lived API key.
   - `session_config` confirms the legal-assistant identity, language, output modality and supported voice. The backend must reject a mismatched persona.

2. `append_context`
   - Request: `{ action, session_id, context }`
   - Used only for explicitly user-approved, minimum necessary legal context. The backend validates ownership and session expiry.

3. `end_session`
   - Request: `{ action, session_id }`
   - Revokes/terminates the session and its short-lived credential where supported.

4. `health`
   - Returns capability and feature-gate status only. It must not create a provider session or make a billable provider call.

## Provider-neutral event contract

The client adapter normalizes provider events into:
- `input_transcription`: { text, final }
- `output_transcription`: { text, final }
- `audio_output`: { mime_type, data }
- `turn_state`: listening | thinking | speaking | ended
- `interrupted`: { reason }
- `error`: { code, retryable, message }

Provider-specific WebSocket/WebRTC event names and payloads belong only in the server/provider adapter. They must not leak into the page controller.

## Legal identity and response policy

The server-side system instruction must define an AI legal-information assistant, not the general Dark Star companion. It must:
- prioritize the selected jurisdiction (default TW) and distinguish statutes, regulations, judgments, facts and inference;
- never invent legal sources, case numbers, quotations, dates or holdings;
- label unsupported claims NOT VERIFIED and require human review;
- state that it is not a licensed attorney and does not replace professional legal advice;
- preserve case/session isolation and never mix another user's history;
- answer only from approved legal knowledge/retrieval routes and the minimum context provided for the current session.

The existing Dark Star service's general-purpose prompt, memory, conversation history and topic behavior must not be inherited.

## Frontend adapter boundary

The existing `VoiceSessionController` remains the UI state-machine owner. A separate `LiveVoiceAdapter` is responsible only for:
- requesting and closing a legal voice session;
- translating provider events into the normalized event contract;
- forwarding microphone audio and receiving response audio;
- exposing `interrupt()` and `close()`;
- keeping ephemeral credentials in memory only.

The controller remains responsible for consent, transcript UI, case context, cancellation, legal API fallback, and avatar state. Audio output must be passed through the existing audio playback/analyser path so the avatar's mouth movement remains synchronized.

The adapter must be optional. When unavailable or disabled, keep the current SpeechRecognition + legal text endpoint + browser SpeechSynthesis path and display its actual mode. Never label browser TTS as Gemini Live or as the Kore voice.

## Required acceptance tests before activation

- Unauthenticated request rejected; expired JWT rejected.
- Feature gate disabled returns a non-provider response and causes zero provider calls.
- `health` causes zero provider calls.
- Session ownership enforced; one user cannot append context to another user's session.
- Consent revocation immediately closes the mic and live session.
- Interrupt stops outbound audio and cancels the active turn.
- Legal persona remains distinct from the Dark Star general-chat persona.
- No long-lived key appears in frontend bundles, responses, logs or browser storage.
- No audio/transcript/case facts are logged or persisted by default.
- Provider free-tier eligibility, billing controls, quotas, and data-use terms are independently verified before activation.
- Test on iPhone Safari and desktop browsers; do not claim support before passing.

## Current implementation status

- Existing avatar renderer and voice state machine: present in the AI Lawyer page.
- Existing browser speech recognition and browser TTS fallback: present.
- Dedicated legal live-voice backend: NOT IMPLEMENTED.
- Provider-specific session protocol: NOT VERIFIED.
- Google project free-tier eligibility and billing lock: NOT VERIFIED.
- Deployment and activation: BLOCKED pending zero-cost and privacy verification.
