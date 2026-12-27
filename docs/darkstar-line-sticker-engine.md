# Dark Star LINE Sticker Engine

First-base AIVAULT-only backend module. No second-base dependencies.

## Supabase Edge Function
- Function: `darkstar-line-sticker-engine`
- Auth: Supabase JWT required (`verify_jwt=true`) plus server-side `auth.getUser` validation.
- Private bucket: `aivault-line-stickers` (created lazily by the function).
- Tables: `aivault_sticker_projects`, `aivault_sticker_jobs`, `aivault_sticker_frames`.

## Actions
- `{ "action": "health" }`
- `{ "action": "create_project", "name": "...", "style_prompt": "...", "character_profile": {} }`
- `{ "action": "create_pack", "project_id": "...", "sticker_count": 8, "frame_count": 8, "frame_delay_ms": 125, "loop_count": 2, "character_profile": {}, "style_prompt": "..." }` — creates 8, 16, or 24 sticker jobs with consistent character prompts.
- `{ "action": "create_job", "project_id": "...", "title": "...", "prompt": "...", "frame_count": 8, "width": 320, "height": 270, "frame_delay_ms": 125, "loop_count": 2 }`
- `{ "action": "upload_frame", "job_id": "...", "frame_index": 0, "png_base64": "..." }`
- `{ "action": "render", "job_id": "..." }`
- `{ "action": "get_job", "job_id": "..." }`

Each frame is a PNG. The pack planner prepares 8/16/24 themed sticker jobs with shared character identity/style constraints. It creates prompts only; image frames still require a verified free image runtime. The original Dark Star source model already exists at `assets/dark-star/technical-dark-star-avatar.glb` (2.47 MB); it is the existing 3D digital-human asset, not a new generated character. Its documented rig has 65 facial Morph Targets, 31 teeth Morph Targets, and 27 bindings. A browser-side renderer is now available at `darkstar-line-sticker-renderer.html`. It loads the existing GLB, maps the prefixed facial Morph Targets, and exports eight transparent 320×270 PNG frames as a ZIP for one selected expression. This renderer is a first implementation and still requires browser visual testing across desktop/iPhone; its ZIP is not yet connected to authenticated Supabase frame uploads or APNG rendering. Supply a project with a complete character profile to lock additional characters consistently. The renderer assembles transparent PNG frames into APNG, checks PNG CRCs and matching dimensions/encoding, enforces 5-20 frames, maximum 320x270 with at least one dimension >=270, transparent RGBA 8-bit PNG frames, whole-second playback duration of 1/2/3/4 seconds, 1-4 loops with combined playback <=4 seconds, and output size below 1 MB. The default 8-frame timing is 125 ms per frame (1 second per play); with the default 2 loops the combined playback is 2 seconds. Output download URLs expire after one hour.

## LINE compliance checks
The backend validation was checked against the official Traditional Chinese [LINE animated sticker guidelines](https://creator.line.me/zh-hant/guideline/animationsticker/) and [APNG timing guidance](https://creator.line.me/zh-hant/guideline/animationsticker/detail/). Final upload acceptance still requires an actual Creator Market test.\n\n## Current limitation (NOT VERIFIED / BLOCKED)
The existing `dark-star-image-generation` Edge Function currently returns `ZERO_SPEND_POLICY_BLOCKED` for POST requests. The new browser renderer uses the already-owned GLB asset and free browser libraries; it does not call paid image providers. It currently exports PNG ZIPs for manual handling; automatic authenticated upload and full 8/16/24 sticker-pack batch generation remain blocked until the UI integration is tested.

## Rollback
Drop the three tables in reverse dependency order. The private storage bucket and files are retained unless separately reviewed and removed.
