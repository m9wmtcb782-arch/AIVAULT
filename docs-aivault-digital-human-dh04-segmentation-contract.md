# DH-04 — Human segmentation result contract

## Implemented
- Defines a stable semantic label vocabulary: background, skin, hair, upper clothing, lower clothing, footwear, accessory, and uncertain foreground.
- Validates model-produced per-pixel Uint8Array masks, dimensions, pixel budgets, source-image SHA-256 provenance, model ID/version, and optional per-pixel confidence values.
- Produces class pixel counts and foreground coverage metadata for downstream reconstruction planning.
- Explicitly requires model.status = MODEL_INFERENCE; demo/mock provenance is rejected.

## Important boundary
This is a result contract and validator only. It does not detect people, generate segmentation masks, identify faces, or infer body geometry. No segmentation model or model weights are bundled or called. A real licensed model adapter must produce the mask before this validator can accept it. Labels are semantic categories, not anatomical landmarks or a rig.

## Data handling
The validator operates on in-memory typed arrays. It does not upload, persist, or transmit photographs or masks.

## Verification
node --test tests/digital-human-segmentation-contract.test.mjs — 8 tests cover valid result metadata, label vocabulary, limits, malformed masks, source binding, model provenance, and confidence values. This does not verify any model's segmentation quality.
