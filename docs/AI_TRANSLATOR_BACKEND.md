# AIVAULT AI Translator backend

Status: implementation staged on `feature/ai-translator-backend-v2` (PR #540). Not deployed.

## Endpoints

Base URL:
`https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-translator`

The translator page currently reads the existing Supabase session from browser storage. It does not initialize a separate Supabase client for automatic token refresh; if the access token expires, the user must sign in again. This is an explicit limitation, not an automatic-refresh guarantee.

The browser sends the project's existing public anon API key in the `apikey` header, plus the signed-in user's access token in `Authorization`. The public key is not a service-role credential; database access remains protected by RLS and the function's explicit user validation. Server-to-server calls use the service-role key only inside the Edge Function.

All endpoints require the current Supabase access token:

`Authorization: Bearer <supabase_access_token>`

The Edge Function validates the token against Supabase Auth and derives the user ID from the verified response. It does not trust a user ID sent by the browser.

For translation, the built-in aliases `gemini-3.6-flash` and `openai/gpt-oss-120b` route to the existing Gemini and Groq Gateway channels; optional aliases may also be added through `TRANSLATOR_MODEL_ROUTES`. The `gateway-auto` selection, or any model without a configured alias, delegates model selection to the Gateway's existing default provider order (Gemini, then Groq). The Gateway's own paid-provider gate remains authoritative; a denied or unavailable Gateway call falls back to MyMemory.

### GET /languages

Returns the language catalogue and the signed-in user's download state.

### POST /download

Body: `{"code":"ja"}`

Returns a short-lived signed URL only when a real artifact has been published to the private `translator-language-packs` bucket and registered in `translation_language_catalog`. It does not mark the package downloaded.

### POST /download/complete

Body: `{"code":"ja","version":"<catalogue-version>"}`

The backend verifies the artifact still exists, then records the authenticated user's completion acknowledgement. Browsers cannot provide cryptographic proof that a file was saved to local disk, so this is an account-level acknowledgement, not forensic proof of local storage.

### GET /history

Returns only the authenticated user's translation history. Supports `limit` (1–100, default 30) and an optional `before` ISO timestamp cursor.

Example: `GET /history?limit=30`

The user ID is derived from the verified access token; callers cannot select another user's history.

### POST /translate

Body:
```json
{
  "text": "要翻譯的文字",
  "from": "zh-TW",
  "to": "en",
  "model": "gateway-auto"
}
```

Response includes `translation`, `provider`, `model`, `requested_model`, and `fallback_used`.

## Model routing and zero-spend behavior

No provider is selected by browser code. The translator accepts only the existing zero-cost Gemini and Groq channels. Built-in aliases map `gemini-3.6-flash` to Gemini and `openai/gpt-oss-120b` to Groq; optional deployment aliases may be added through `TRANSLATOR_MODEL_ROUTES` only after verifying the upstream model exists and is zero-cost. The `gateway-auto` selection (or any alias without an explicit mapping) omits provider/model fields so the existing Gateway chooses its configured default order: Gemini, then Groq. A configured alias cannot bypass the Gateway's own provider allowlist. Grok/xAI is deliberately excluded from this translator, even if another Gateway workflow supports separately authorized paid use. If the internal secret is absent or the Gateway call fails, translation falls back to MyMemory. In fallback mode, source text is transmitted to MyMemory; users should not submit confidential material unless they accept that third-party processing. Do not set paid-provider allowlists or paid API secrets for this feature.

The translator reads the existing `AI_GATEWAY_INTERNAL_SECRET` (or `GATEWAY_INTERNAL_SECRET`) without exposing it to the browser. It does not modify the AI Gateway.

## Language packages and offline limitation

The migration seeds the language catalogue and creates a private Storage bucket. Catalogue entries intentionally have no `storage_path`, `package_version`, or checksum until real model artifacts are published. Therefore the download endpoint returns `LANGUAGE_PACK_NOT_PUBLISHED` rather than pretending to download a package.

A successfully downloaded file is not, by itself, an offline translation engine. A browser-compatible inference runtime and compatible model artifacts still need to be built and tested before enabling the offline toggle. Current implementation keeps offline mode disabled unless both languages have completed package downloads; a later runtime integration must add an explicit runtime-ready check.

## Database

Migration creates:
- `translation_language_catalog`
- `translation_language_downloads`
- `translation_history`

RLS is enabled on all three. Authenticated users can read only their own download records and translation history. Writes are performed by the Edge Function after JWT verification using the server-side service role. No service-role key or provider secret is sent to the browser.

## Deployment

1. Review and merge the pull request.
2. Apply the migration to the existing AIVAULT Supabase project.
3. Deploy `supabase/functions/aivault-translator` with platform JWT verification enabled and keep the function's explicit Auth user validation as defense in depth.
4. Publish real model package artifacts and set their catalogue metadata only after checksums, model licence, size, and runtime compatibility have been verified.
5. Test with a normal signed-in member account and verify another account cannot read the first user's history or download records.

No production schema or Edge Function was changed by this branch creation.
