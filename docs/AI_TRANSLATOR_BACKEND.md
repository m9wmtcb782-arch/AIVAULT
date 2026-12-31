# AIVAULT AI Translator backend

Status: implementation staged on `feature/ai-translator-backend`. Not deployed.

## Endpoints

Base URL:
`https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-translator`

All endpoints require the current Supabase access token:

`Authorization: Bearer <supabase_access_token>`

The Edge Function validates the token against Supabase Auth and derives the user ID from the verified response. It does not trust a user ID sent by the browser.

### GET /languages

Returns the language catalogue and the signed-in user's download state.

### POST /download

Body: `{"code":"ja"}`

Returns a short-lived signed URL only when a real artifact has been published to the private `translator-language-packs` bucket and registered in `translation_language_catalog`. It does not mark the package downloaded.

### POST /download/complete

Body: `{"code":"ja","version":"<catalogue-version>"}`

The backend verifies the artifact still exists, then records the download against the authenticated user.

### POST /translate

Body:
```json
{
  "text": "要翻譯的文字",
  "from": "zh-TW",
  "to": "en",
  "model": "grok-4.7"
}
```

Response includes `translation`, `provider`, `model`, `requested_model`, and `fallback_used`.

## Model routing and zero-spend behavior

No provider is selected by browser code. Optional deployment configuration `TRANSLATOR_MODEL_ROUTES` maps UI model aliases to the existing AIVAULT AI Gateway's provider/model interface, for example:

```json
{
  "gemini-3.8-flash": { "provider": "gemini", "model": "gemini-3.6-flash" }
}
```

This is a configuration example, not a claim that the UI model name is an actual upstream model identifier. Only configure aliases after verifying the upstream model exists and its usage is zero-cost. The existing AI Gateway independently enforces `AIVAULT_ZERO_COST_PROVIDER_ALLOWLIST`; a configured alias cannot bypass that gate. The Gateway also has a separate paid-authorization gate for Grok (`PAID_API_ALLOW=gateway_grok_explicit`), so this zero-spend implementation does not enable Grok routing. If the route is absent, the internal secret is absent, or the Gateway call fails, translation falls back to the existing free MyMemory endpoint through the server. In fallback mode, source text is transmitted to MyMemory; users should not submit confidential material unless they accept that third-party processing. Do not set paid-provider allowlists or paid API secrets for this feature.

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
3. Deploy `supabase/functions/aivault-translator` with JWT verification disabled at the platform layer because the function performs explicit Auth validation itself. Keep the function's manual token validation.
4. Publish real model package artifacts and set their catalogue metadata only after checksums, model licence, size, and runtime compatibility have been verified.
5. Test with a normal signed-in member account and verify another account cannot read the first user's history or download records.

No production schema or Edge Function was changed by this branch creation.
