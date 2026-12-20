# DH-19 — glTF Skeleton Animation Export

## Implemented
- Wraps the DH-17 CPU GLB export and appends standard glTF 2.0 animation accessors/channels.
- Serializes per-joint translation, quaternion rotation and scale keyframes.
- Maps the AIVAULT 17-joint names to the corresponding DH-17 glTF joint nodes.
- Writes aligned little-endian float accessors and updates GLB JSON/BIN chunks.
- Preserves facial expression and viseme weight curves in glTF `extras.aivaultAnimation`.
- Validates animation sampler/channel references and retains the embedded photo texture.

## Important boundary
- Joint TRS tracks are standard glTF animation channels.
- Facial and viseme curves are timeline metadata only: DH-12 has no face morph target mesh, so no face deformation is exported yet.
- No audio decoding, forced alignment, viseme prediction, motion capture, IK or physics is performed.
- Browser viewer, third-party GLB loader and iPhone playback remain REQUIRES TEST.

## Verification
- Synthetic tests authored for joint animation channels, facial/viseme metadata, static clips and invalid tracks.
- Tests have not been executed in this environment.

CPU JavaScript only. No CUDA, paid APIs, Supabase, secrets, agent-role changes, workflow edits or existing UI changes. Rollback: close PR or revert commits.
