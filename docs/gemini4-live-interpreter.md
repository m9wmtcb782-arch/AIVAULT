# AIVAULT Gemini 4 Live Interpreter (draft)

This is an isolated, opt-in speech-to-speech interpreter. It does not replace the existing translator endpoint or the Dark Star Live Voice function.

## Architecture

- Browser captures mono audio and resamples it to signed 16-bit PCM, 16 kHz.
- The Edge Function authenticates the Supabase user with `auth.getUser(accessToken)`.
- The Edge Function opens two Gemini Live Translate sessions:
  - Session A targets the selected source language, translating the opposite language into it.
  - Session B targets the selected destination language.
- Both sessions receive the same microphone audio. `echoTargetLanguage: false` suppresses playback when the input is already in that session's target language.
- Gemini returns 24 kHz PCM audio and optional synchronized transcripts.
- The browser schedules PCM audio playback and temporarily suppresses microphone capture while translated audio is playing to reduce acoustic feedback.

## Required server-side environment

The function intentionally has no fallback to the existing `GEMINI_API_KEY` or `GOOGLE_API_KEY`.

The browser sends the Supabase access token only as the first encrypted WebSocket data frame after TLS connection establishment. It is not placed in the URL or WebSocket subprotocol headers. The function verifies it with `auth.getUser()` before opening Gemini sessions.

Required:
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `GEMINI_LIVE_TRANSLATE_FREE_API_KEY`: a dedicated Gemini Developer API key for a project whose Free tier and billing state have been checked by the project owner.
- `GEMINI_LIVE_TRANSLATE_FREE_TIER_CONFIRMED=true`: explicit operator guard.
- `GEMINI_LIVE_TRANSLATE_ENABLED=true`: explicit activation guard.

Both activation guards default to disabled. The confirmation flag is an operator assertion, not a technical billing lock. Do not set it unless the Google project is verified to have no billing account or paid tier enabled. If Google reports quota exhaustion (for example HTTP 429), the session must stop; there is no paid fallback.

Gemini Free tier content may be used by Google to improve its products. The UI therefore requires explicit consent and warns users not to speak confidential or sensitive information. Do not use this Free-tier route for confidential, student, legal-client, health, or other protected data.

## Deployment notes (not performed by this PR)

- Deploy only after reviewing this draft and confirming the Google project is Free tier with billing disabled.
- Supabase's JWT gateway pre-validation must be disabled for this function because AIVAULT sessions may use asymmetric JWTs; the function performs its own user verification using `auth.getUser(token)`. Deploy with the equivalent of `--no-verify-jwt`, retaining the in-function authentication.
- Do not expose either API key or the service-role key to the browser.
- Do not modify the existing `technical-dark-star-live-voice-v2`, `aivault-translator`, database schema, RLS, or GitHub Actions workflows.

## Known limitations / tests required

- Two concurrent Gemini Live Translate sessions are required for automatic bidirectional language routing. This doubles session concurrency compared with a one-way translator.
- Browser audio uses ScriptProcessorNode for broad current Safari compatibility; it is deprecated and must be tested on supported iPhone Safari versions.
- Microphone capture is briefly suppressed during translated playback to reduce feedback. This is turn-oriented, not true full-duplex interruption handling.
- The Edge Function enforces Gemini 4 Live Translate’s documented BCP-47 language allowlist. The UI normalizes AIVAULT aliases such as `zh-TW` to `zh-Hant` and `en-GB` to `en`; unsupported language pairs are blocked before connection.
- Verify the WebSocket subprotocol authentication path and Edge Runtime WebSocket proxy behavior.
- Verify the model's setup message, transcript event shapes, PCM chunking, and actual free-tier quota in a test project.
- No iPhone end-to-end test has passed yet. No production deployment is included.
