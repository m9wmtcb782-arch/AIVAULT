# DH-56 — Mandarin phone-to-Dark Star control map

## Pipeline contract

The registry connects existing stages without inventing an unreviewed default:

1. DH-37 supplies the native Mandarin initial/final phone inventory.
2. This registry compiles reviewed phone -> viseme labels for DH-55.
3. The same registry compiles viseme -> named control weights for DH-56.
4. DH-57 converts those controls to the pinned Dark Star GLTF morph indices.
5. DH-58/DH-59 apply the timeline against a loaded, manifest-verified scene.

## Review gate

`dh56-mandarin-darkstar-candidate-map.json` currently contains 66 candidate entries covering the DH-37 initials, finals and explicit silence tokens.

**None of these entries is approved.** The values are provisional articulatory hypotheses, not measured or perceptually validated Mandarin singing shapes.

- Default compilation emits only `status: "approved"` entries.
- Candidate entries are excluded by default, so the current production maps are empty until a human reviewer approves evidence.
- `includeCandidates: true` enables preview-only output and labels it `PREVIEW_ONLY_CANDIDATES_INCLUDED`.
- Approval requires a reviewer ID/time and a matching DH-39 corpus sample: same audio SHA-256, approved annotation containing the phone, singing/mixed recording mode, matching reviewer/date, explicit rights/consent and a digital-human viseme/lip-sync calibration usage scope.
- Unknown phones are rejected; the compiler never guesses a fallback profile.

## Asset pin

The mapping set is bound to Dark Star GLB Git blob SHA-1 `a73ecfec3d383ec27b9f50642e039bf1427f1c18`. The compiler checks this against the DH-57 binding manifest and refuses a different asset fingerprint.

The current binding manifest includes 27 controls, including:
- `face_mpb_up`
- `face_mpb_down`
- `teeth_mpb`

These target names and indices exist in the pinned GLB manifest. Their candidate weights are not yet approved.

## API

```js
const compiled = compileDH56MandarinVisemeMap(mappingSet, darkStarBindings);

// Pass these directly to DH-55 and DH-56 only after approved entries exist.
const dh55 = createDH55PhonemeVisemeTimeline({ ..., visemeMap: compiled.visemeMap });
const dh56 = createDH56FacialRigControls({ ..., visemeControls: compiled.visemeControls });
```

## Limits

- This is a rule-based, review-gated registry, not a trained articulatory model.
- The candidate values are not a production Mandarin mapping.
- Real speech/singing recordings, visual review, coarticulation quality and iPhone Safari remain REQUIRES TEST.
- No audio is uploaded or stored by this compiler; it consumes only mapping metadata and review provenance.


## Browser preview

The DH-59 local-audio lip-sync lab has a **Load 66 Mandarin candidate mappings (preview)** action. It explicitly calls the compiler with `includeCandidates: true`, fills the DH-55/DH-56 JSON inputs and displays `PREVIEW_ONLY_CANDIDATES_INCLUDED`. It does not change any entry to approved and does not upload audio or annotation data.
