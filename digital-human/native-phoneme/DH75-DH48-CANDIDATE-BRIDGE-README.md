# DH-75 → DH-48 Candidate Alignment Bridge

**Stable feature slug:** `dh75-dh48-candidate-alignment-bridge`  
**Legacy labels:** DH-75 CTC alignment candidate → DH-48 native phone-to-viseme bridge  
**Status:** Candidate-only integration; not production lip-sync approval.

## Purpose

The DH-75 pipeline returns timed CTC/known-phoneme segments as `alignment.phonemes[]` with `symbol`, `startMs`, `endMs`, `durationFrames`, and human-review flags. The mainline DH-48 bridge historically accepted only DH-47's `segments[].phone` envelope. This bridge adds a separately validated DH-75 input path without pretending that DH-75 is DH-47.

## Contract checks

The DH-48 builder accepts a DH-75 result only when:
- The top-level DH-75 method, version, candidate status and no-upload/no-ASR flags match the expected contract.
- The acoustic output must match the DH-75/DH-79/DH-78 CTC posterior contract, carry a 64-character checkpoint SHA-256, and explicitly remain `modelTrainingVerified: false`, human-review-required and not uploaded. The bridge preserves the checkpoint digest but does not independently reverify the checkpoint; integrity verification is an upstream DH-79 responsibility.
- The DH-74 alignment is explicitly candidate-only, uses the DH-83 duration model, and reports that the source timeline was not mutated.
- Top-level, acoustic and alignment source-audio SHA-256 values and durations match.
- Acoustic frame-time/posterior arrays, phone inventory, alignment summary, frame coverage, hop size and per-phone frame/time boundaries are internally consistent.
- Each phone symbol exists in the supplied phone inventory and each segment remains marked for human review.

The bridge maps the DH-75 `symbol` field to the DH-48 `phone` field unchanged. It does not transliterate, run G2P, infer a Mandarin phone, or guess an unsupported viseme. A phone absent from the explicit DH-48 rule table is rejected with `DH48_PHONE_UNMAPPED`.

## Output and downstream preview

The output preserves source audio hash, DH-75 method/version/status, checkpoint SHA-256, model architecture, and the fact that training is not independently verified. Checkpoint integrity is not re-proven by this bridge. It is marked `candidateOnly: true` and `productionEligible: false`.

The existing DH-48→DH-56 candidate preview adapter can consume the per-phone `phones[]` output when `includeCandidates: true`. That downstream adapter remains `previewOnly: true` and `productionEligible: false`; missing or rejected phone mappings block the entire preview.

## Verification and limitations

The new Node integration test uses a synthetic DH-75-shaped result with Pinyin-like phone labels `b` and `a` to verify DH-48 mapping and DH-56 candidate preview. It also verifies rejection of unknown phone symbols, provenance mismatches, duration overrides, and inconsistent frame/time coverage.

This does **not** prove the real DH-78 model was trained or evaluated on an approved singing corpus, does not establish phone accuracy, and does not approve DH-56 morph profiles. Real singing and held-out singer evaluation remain NOT VERIFIED.