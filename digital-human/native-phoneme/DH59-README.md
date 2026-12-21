# DH-59 — Browser Viseme Driver

## Purpose
DH-59 is a host-driven adapter from a DH-56 reviewed viseme timeline and DH-58 audio clock to a renderer callback. It does not own audio playback, requestAnimationFrame, DOM, WebGL, Three.js or a face mesh.

## Host integration
1. Create a driver with the DH-56 result and a renderer implementing `applyVisemeChannels(channels, metadata)`.
2. Call `start(sample)` after playback begins.
3. Call `tick(sample)` from the host's existing render loop, passing audio output time and monotonic time from the same playback session.
4. Call `pause(sample)`, `start(sample)` to resume, or `seek(sample)` after a seek.
5. Call `dispose()` when the digital human is removed; optional `resetVisemes` clears mouth channels.

## Guardrails
- The driver uses the DH-58 clock math and preserves source audio hash and review batch provenance.
- It never creates timers or animation loops and does not access browser globals.
- It does not claim that a renderer callback deforms a real face mesh; that is an external renderer responsibility.
- No audio playback, microphone, ASR, source separation, training, network, paid APIs, Supabase, workflow, existing role or second-base changes.

## Validation
Eight synthetic Node tests are authored. Execution on this exact PR head is NOT VERIFIED. Browser/iPhone Safari, real output timestamp semantics, GPU/render-loop performance, Bluetooth latency and perceptual singing lip-sync remain REQUIRES TEST.

## Rollback
Close the DH-59 PR or revert its three files. No production branch is modified.
