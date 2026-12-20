# DH-18 — CPU Human Animation Core

## Implemented
- Versioned 17-joint animation clip contract.
- Local joint translation, unit quaternion rotation and positive scale keyframes.
- Linear translation/scale interpolation and quaternion SLERP.
- Looping and clamped timeline sampling.
- Independent facial expression and viseme weight tracks.
- Default neutral transforms and zero face/viseme weights for untracked channels.
- Validation for track identity, keyframe order, duration, quaternion normalization and weight bounds.

## Interfaces
- `createHumanAnimationClip(input)` validates and freezes a clip.
- `sampleHumanAnimation(clip, seconds, {loop})` returns per-joint TRS plus face and viseme weights.
- `validateHumanAnimationClip(clip)` returns validation metadata.
- Time is seconds; quaternion order is XYZW.

## Limits
- This is a motion data contract and CPU sampler, not a motion-capture model, inverse-kinematics solver, physics engine, or learned facial animation model.
- Face channels are scalar controls; they do not yet deform a face mesh because DH-12 has no facial topology or morph targets.
- Viseme tracks must be supplied by an upstream speech/audio alignment engine; no audio is decoded or analyzed here.
- DH-17 GLB export does not yet serialize animation channels. That is a subsequent integration step.
- Real-time browser/iPhone playback and perceptual quality remain REQUIRES TEST.

## Verification
- Synthetic tests authored for interpolation, face/viseme tracks, looping/clamping and invalid inputs.
- Tests have not been executed in this environment.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent-role changes, workflow edits or existing UI changes. Rollback: close PR or revert commits.
