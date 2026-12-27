# Dark Star Sticker Engine

Supabase Edge Function: `dark-star-sticker-engine`

## Purpose

Provides a zero-provider-call backend for Dark Star to plan animated sticker packs, validate transparent PNG frames, and encode those frames into APNG. It does not call paid image-generation providers.

## Authentication

The function is deployed with platform JWT verification disabled so trusted AIVAULT server-to-server agents can call it. Every POST request must include:

- `x-aivault-internal: <shared internal secret>`

The secret is read server-side from `AIVAULT_INTERNAL_SECRET`, `GATEWAY_INTERNAL_SECRET`, or `COMPUTE_COORDINATOR_SECRET`. If none is configured, the function fails closed with `ENGINE_NOT_CONFIGURED`. Never place this secret in browser code.

## Actions

### Health

```json
{ "action": "health" }
```

### Plan a sticker pack

```json
{
  "action": "plan",
  "character": "固定角色外觀與服裝描述",
  "style": "原創 Q 版插畫",
  "sticker_count": 8,
  "frames_per_sticker": 8,
  "frame_duration_ms": 120,
  "emotions": ["開心", "感謝", "晚安"]
}
```

The engine returns 8 sticker specifications and per-frame prompts. Allowed pack counts are 8, 16, or 24. Each sticker uses 5–20 frames and a total duration no longer than 4 seconds.

### Assemble APNG

```json
{
  "action": "assemble",
  "filename": "dark-star-happy.png",
  "frame_duration_ms": 120,
  "play_count": 1,
  "frames": [
    "data:image/png;base64,...",
    "data:image/png;base64,...",
    "data:image/png;base64,...",
    "data:image/png;base64,...",
    "data:image/png;base64,..."
  ]
}
```

Frames must be transparent-capable 8-bit RGBA or grayscale-alpha PNG, all the same size, and no larger than 320 x 270 px. The response includes `mime_type: image/apng` and `apng_base64`. Set `store: true` to optionally save the artifact in the existing `aivault-files` bucket; this requires the existing server-side Supabase service-role environment variable.

## Current capability boundary

- Implemented: sticker planning, frame prompt generation, PNG validation, APNG encoding, optional Storage upload.
- Not implemented: image synthesis. The existing image-generation Edge Function currently blocks POST generation under the zero-spend policy. This engine deliberately does not bypass that restriction or call an unverified/paid provider.
- NOT VERIFIED: live authenticated invocation and an end-to-end APNG playback test. Deployment status alone is not proof of runtime success.
