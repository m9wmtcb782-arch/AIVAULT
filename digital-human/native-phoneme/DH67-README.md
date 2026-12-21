# DH-67 — Local full-song CPU inference runner

DH-67 connects the existing DH-48 checkpoint importer, DH-52 local audio-file inference, DH-63 frame-to-phone candidate segmenter, and DH-66 overlap planner/merger.

## Browser workflow

1. Load a DH-48 JSON checkpoint exported by the local DH-51 training workbench.
2. Require a caller-supplied rights/consent declaration and evidence reference for inference/evaluation.
3. Verify the checkpoint SHA-256 envelope and DH-46 tensor/training provenance.
3. Declare the audio rights source, evidence reference, rights confirmation, consent confirmation and permitted inference/evaluation scope. These are user declarations, not independent legal verification.
4. Select one local audio file. The browser hashes the exact source bytes and decodes the file with Web Audio.
5. Downmix each bounded chunk to mono PCM16 WAV, retaining the decoded sample rate.
6. Run DH-52 on each chunk sequentially with the imported in-memory model.
7. Verify each generated chunk's SHA-256 against DH-52's reported source hash.
8. Convert frame predictions to DH-63 candidate segments.
9. Merge candidates using DH-66 global timestamps, overlap ownership and conflict handling.
10. Export the resulting JSON locally if desired.

## Limits

- Source file: 64 MiB maximum by default.
- Duration: 10 minutes maximum, also constrained by the decoded PCM channel-sample budget.
- Decoded audio: mono or stereo; sample rate 8–192 kHz.
- Chunks: at most 20 seconds, 400 ms overlap by default, at most 32 chunks.
- Each chunk uses the existing DH-52 32 MiB / 20-second bounds.
- Inference is sequential. Cancellation is checked between chunks; a currently running chunk finishes before cancellation takes effect.

## Output and safeguards

- Exact original-file SHA-256 plus per-chunk WAV SHA-256 provenance.
- Model checkpoint and per-chunk checksums verified; model signature, rights declarations and trained-weight quality are **not** independently verified.
- The model schema does not record its training sample rate, so sample-rate compatibility is NOT VERIFIED.
- The DH-47 checkpoint does not currently record its training sample rate; compatibility between training and inference sample rates is **NOT VERIFIED**.
- Rights/consent evidence references are retained in the output, but the runner does not independently inspect or authenticate the referenced evidence.
- Every segment remains `candidate` and `reviewRequired: true`.
- No transcript, forced alignment, `aligned` status or approval is generated.
- Unknown and low-confidence candidates remain visible; conflicting seam labels are retained for human review.
- Rights declarations are required before processing; the user must supply an evidence reference and explicitly confirm rights and consent.
- No network inference, upload, backend, Supabase or persistent storage.

## DH-66 correction included

DH-63 can produce unknown candidates when the model abstains. DH-66 preserves null phone/tone only when explicitly marked `unknown_candidate`, and does not merge unknown candidates across chunk seams. Low-confidence and model-abstained states are preserved when same-label candidates merge.

## Validation

- Synthetic Node tests exercise a 21-second local WAV through two chunks, the real DH-48 importer, DH-52 CPU inference, DH-63 segmentation and DH-66 merge.
- Browser smoke test uses a synthetic checkpoint and synthetic WAV to verify the UI pipeline and no-upload boundary.
- These fixtures validate integration mechanics only. They do **not** validate model accuracy, real Mandarin singing, accompaniment robustness, natural lip-sync, or iPhone Safari performance.
