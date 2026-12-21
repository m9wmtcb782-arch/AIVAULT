# DH-44 — Web Worker chunked audio analysis

- Moves DH-41 timing review and DH-42 spectral analysis into a module Web Worker.
- Processes 2-second chunks by default, with frame-aligned overlap to avoid dropped boundary frames.
- Reports progress and supports cancellation between chunks.
- Keeps the hard 20-second duration cap; maximum 8 channels, 64 MiB copied PCM transfer, and 4-second maximum chunk size.
- Audio is decoded by the browser and copied/transferred locally; no upload, backend, Supabase, paid API, or agent-role changes.
- All timing suggestions remain `accepted: false` and require human review.

## Limitations
- Browser decoding and copying channel PCM still occur on the main thread.
- Cancellation is observed between chunks, not in the middle of one chunk.
- 20 seconds remains the hard limit pending real-device memory and performance testing.
- No ASR, lyric/phoneme recognition, forced alignment, source separation, singing classifier, or trained model inference.
- Node tests use synthetic signals and a fake Worker; real Worker, browser audio, iPhone Safari, and real recordings remain REQUIRES TEST.
