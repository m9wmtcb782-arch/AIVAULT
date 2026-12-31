# Dark Star Legal Live Voice Adapter Contract

Status: DESIGN ONLY — NOT DEPLOYED, NOT ENABLED, PROVIDER PROTOCOL NOT VERIFIED.

## Purpose

The AI Lawyer page is a legal-capability workspace of the existing AIVAULT Dark Star assistant. There is one assistant identity: **Dark Star**. Legal expertise is an on-demand skill set activated by the content of the user's request; it is not a second lawyer persona or a replacement for Dark Star's general-chat identity.

The page may use its own isolated legal voice session so legal case context, consent, and retrieval remain separated from general chat. Sharing the Dark Star identity does NOT mean sharing or changing the existing general-chat session, prompt, memory store, or Edge Function.

## Non-negotiable boundaries

- First-base repository only: `m9wmtcb782-arch/AIVAULT`.
- Do not modify the existing `technical-dark-star-live-voice-v2` function, its prompts, roles, secrets, or runtime.
- Do not access or modify the second-base repository.
- Do not change the general Dark Star chat pages, shared chat controller, existing voice service, or their memory behavior in this PR.
- No provider key, service-role key, or long-lived credential in browser code.
- Require an authenticated AIVAULT user and explicit, revocable voice consent.
- Do not send confidential case material to public-search endpoints.
- No provider session may be created unless a server-side feature gate is enabled.
- The feature gate is not a billing lock. Activation is blocked until zero-cost eligibility, technical billing prevention, quota limits, and data-use/privacy terms are verified.
- Never silently fall back to a paid provider. If the free route is unavailable, report BLOCKED and retain text/browser-TTS fallback.
- Do not persist raw microphone audio by default. Do not log prompts, transcripts, audio, ephemeral credentials, or case facts.

## Identity and skill routing

- Assistant identity, display name, avatar and conversational tone: Dark Star.
- Legal skill activation: only within the legal workspace or when an explicitly authorized legal capability is invoked.
- Non-legal questions remain on Dark Star's ordinary general-chat path; this legal workspace must not silently redirect or rewrite general-chat requests.
- Mixed legal questions may activate multiple legal domains in parallel, then synthesize one answer in Dark Star's voice.
- Domain selection is routing metadata, not a persona switch. Do not create separate civil-law/criminal-law/etc. character identities.
- The legal response pipeline must distinguish jurisdiction, applicable date, facts, legal issues, rules, application, counterarguments, conclusion, and source verification.
- If a domain cannot be confidently classified, ask a concise clarification or use a conservative multi-domain retrieval plan. Never invent a source to fill a gap.
- Legal output must state that Dark Star is an AI legal-information assistant, not a licensed attorney, and does not replace professional legal advice.

## Proposed isolated first-base endpoint

`POST /functions/v1/dark-star-legal-live-voice`

This is a proposed endpoint only. It must not proxy to, mutate, or share a live session with the existing general Dark Star voice function.

All requests require:
- `Authorization: Bearer <current AIVAULT user JWT>`
- JSON content type
- a supported action
- explicit consent for microphone/audio use

### Actions

1. `create_session`
   - Request: `{ action, locale: "zh-TW", assistant_id: "dark-star", capability: "legal", case_id?: string, consent: true }`
   - Response: `{ ok, session_id, expires_at, transport, connection, session_config }`
   - `connection` may contain only a short-lived, session-scoped credential or connection descriptor if required by the provider's documented protocol. Never return a long-lived API key.
   - `session_config` must confirm Dark Star identity and legal capability scope.

2. `append_context`
   - Request: `{ action, session_id, context }`
   - Accept only explicitly user-approved, minimum-necessary legal context. Validate session ownership and expiry.

3. `end_session`
   - Request: `{ action, session_id }`
   - Terminate the session and revoke short-lived credentials where supported.

4. `health`
   - Return capability and feature-gate status only. Must not create a provider session or make a provider call.

## Provider-neutral event contract

The client adapter normalizes provider events into:
- `input_transcription`: { text, final }
- `output_transcription`: { text, final }
- `audio_output`: { mime_type, data }
- `turn_state`: listening | thinking | speaking | ended
- `interrupted`: { reason }
- `error`: { code, retryable, message }

Provider-specific WebSocket/WebRTC event names and payloads belong only in the isolated provider adapter.

## Frontend adapter boundary

The legal workspace's `VoiceSessionController` remains the UI state-machine owner. A separate `LiveVoiceAdapter` is responsible only for:
- requesting and closing an isolated legal voice session;
- normalizing provider events;
- forwarding microphone audio and receiving response audio;
- exposing `interrupt()` and `close()`;
- keeping ephemeral credentials in memory only.

The controller remains responsible for consent, transcript UI, case context, cancellation, legal API fallback, and Dark Star avatar state. Audio output must use the existing legal page audio playback/analyser path so lip sync remains synchronized.

When live voice is unavailable, retain the current speech-recognition + legal text endpoint + browser SpeechSynthesis path and display its actual mode. Never label browser TTS as Gemini Live or as the Kore voice.

## Required acceptance tests before activation

- Unauthenticated request rejected; expired JWT rejected.
- Disabled feature gate causes zero provider calls.
- `health` causes zero provider calls.
- Session ownership enforced; one user cannot append context to another user's session.
- Consent revocation immediately closes microphone and live session.
- Interrupt stops outbound audio and cancels the active turn.
- Legal capability remains Dark Star; no separate lawyer persona is created.
- General Dark Star chat routes, prompts, voice service, and memory remain unchanged.
- No long-lived key appears in frontend bundles, responses, logs, or browser storage.
- No audio/transcript/case facts are logged or persisted by default.
- Zero-cost eligibility, billing controls, quotas, and provider data-use terms independently verified.
- Test on iPhone Safari and desktop browsers; do not claim support before passing.

## Current implementation status

- Dark Star female avatar renderer on the legal page: present in PR source; browser visual test NOT VERIFIED.
- Existing legal-page browser speech recognition and browser TTS fallback: present in source.
- Deterministic multi-domain keyword routing hints: present in PR source; automated test execution NOT VERIFIED.
- Model-driven legal intent classification and backend retrieval dispatch: NOT IMPLEMENTED.
- Dedicated legal live-voice backend: NOT IMPLEMENTED.
- Provider-specific session protocol: NOT VERIFIED.
- Provider zero-cost eligibility and billing lock: NOT VERIFIED.
- General Dark Star chat isolation: source boundary intended; cross-page regression test NOT RUN.
- Deployment and activation: BLOCKED pending zero-cost, privacy, and acceptance verification.
