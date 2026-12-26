# Autonomous Compute Hunter — Phase 1

Status: IMPLEMENTATION DRAFT — NOT DEPLOYED. No production migration or provider account action.

## User requirement

AIVAULT itself must perform discovery. This is not a workflow that asks the owner to register on a provider website. The Hunter performs read-only searches against public catalogs without a provider API key, provider account, trial, or paid subscription.

## Phase 1 capability

- An authenticated AIVAULT owner invokes `aivault-compute-hunter-v1` with an empty JSON object; no search terms or provider registrations are required from the owner.
- The Hunter internally runs a fixed set of workload searches (LLM inference, text generation, image generation, speech/audio, and video generation) against the public Hugging Face Spaces catalog. A targeted query remains optional.
- It returns bounded candidate metadata (Space ID, public URL, SDK, tags, likes, last-modified timestamp).
- Search is server-side; no TinyFish credential, search subscription, browser automation, signup, or payment is involved. AIVAULT supplies the search profile itself.
- The function uses the existing Supabase user session only to authorize the AIVAULT request. It does not ask the owner to create another provider account.
- Each candidate is explicitly marked `cost_class=unknown`, `availability=NOT_VERIFIED`, and `dispatch_eligible=false`. A public listing is not proof of free compute, live runtime, GPU access, or permission to run arbitrary workloads.

## Explicit non-actions

- No provider registration, OAuth grant, account creation, trial activation, payment method, paid instance, or provider secret request.
- No remote install script, shell command, model code, or workload is executed.
- No automatic deployment or task dispatch.
- No existing Coordinator, Bridge, node, agent role, RLS policy, or workflow is changed.
- No discovery candidate is represented as a usable node until independent checks and owner authorization are implemented.

## Why not reuse free-discovery-search/TinyFish

The existing `free-discovery-search` implementation is gated by a runner secret, feature flags, approved-agent/region lists, and TinyFish API key/terms approval. Those values are not verified and this is not a no-registration search path. Hunter Phase 1 avoids that dependency and queries a public catalog directly.

## Next engineering gates

1. Add provider-specific runtime inspection and official terms/cost verification, with evidence timestamps and expiry.
2. Add additional public sources only when their APIs/terms can be verified and the source represents actual compute capacity.
3. Add an opt-in volunteer-node invitation protocol; a public directory entry is never treated as consent.
4. Add benchmark challenge and free-cost eligibility gates before a resource can be enrolled or receive tasks.
5. Persist candidates to `compute_resource_discovery` only after the Phase 1 schema migration has passed isolated SQL, RLS, rollback, and integration tests.

## Validation status

- Source-level bounds: five built-in autonomous search profiles; optional query 2–120 chars; max 10 results per profile and 30 unique results total; 12-second timeout; 512 KB response cap; 2 KB request cap.
- Upstream: Hugging Face public Spaces API, no API key.
- Runtime/API behavior: REQUIRES TEST against live Edge Function.
- Free capacity, uptime, inference compatibility, and terms for each candidate: NOT VERIFIED.
- Production deployment: NOT AUTHORIZED / NOT PERFORMED.
