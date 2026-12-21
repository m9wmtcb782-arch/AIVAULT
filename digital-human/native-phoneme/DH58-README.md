# DH-58 — CPU viseme jitter smoothing

## Purpose
Smooths interior temporal jitter in existing DH-18 viseme tracks while preserving silence, nonzero-run boundaries, and caller-protected articulation intervals.

## Method
- Resamples viseme tracks on a bounded uniform time grid plus original keyframe times.
- Applies a three-tap temporal filter only to interior positive-weight samples.
- Preserves zero-weight samples and the onset/offset edges of each positive run.
- Accepts protected intervals for plosives, silence, or manually marked articulation boundaries.
- Preserves existing joint and face tracks and returns a new DH-18 animation clip.

## Limitations
- This is a deterministic CPU filter, not learned coarticulation or facial biomechanics.
- Protected intervals must be supplied by the caller.
- It does not infer phonemes or alter audio timing.
- Browser, renderer, real-speech, singing, and iPhone Safari tests remain required.
