# DH-90 — Local browser Log-Mel sample extractor

## Purpose
DH-90 turns a local singing-audio segment into a sequence-labelled sample accepted by the DH-65 CTC training schema. It is a data-preparation tool, not the trained singing recognizer.

## Processing
- Decodes a local audio file with the browser Web Audio API.
- Downmixes channels to mono.
- Computes SHA-256 over the original file bytes.
- Resamples to 16 kHz using a windowed-sinc CPU resampler.
- Extracts 80-bin HTK Log-Mel features with 25 ms frames and 10 ms hop.
- Applies pre-emphasis and a Hamming window before a 1024-point FFT.
- Packages human-reviewed phone sequence labels and the DH-65 sample metadata.

## Use
Open `dh90-local-logmel-sample.html` over HTTPS. Select an audio file, choose a segment (maximum 55 seconds), enter a unique sample ID and stable singer ID, supply a phone inventory and the segment's reviewed phone sequence, then confirm both rights and annotation declarations. The tool downloads a JSON array containing one DH-65 sample.

The sample can be combined with other exported sample arrays for DH-65 training. Each clip gets a generated unique sample ID by default; keep the same singer ID for the same person and keep the phone inventory and its order identical across samples. DH-65 requires at least three distinct speakers and disjoint train/validation/test speaker splits. One sample alone cannot train a model.

## Resource limits
- Source audio: at most 100 MB and 5 minutes.
- Each extracted segment: at most 55 seconds and 6,000 frames.
- Output feature dimension: 80.
- CPU/browser only; no CUDA, external package, network, upload, paid API, or cloud model.

## Data and rights
- Audio bytes are processed in the current browser and are not included in the exported sample; only their SHA-256 hash and extracted features are retained.
- The rights field is `PASSED_DECLARATIONS_ONLY`; it records the user's declaration and is not independent proof of ownership or consent.
- The annotation field is `APPROVED_HUMAN_ANNOTATION` only after the user explicitly confirms manual review.
- Phone sequences must be supplied by the user and checked by a human. DH-90 does not transcribe lyrics or infer pronunciations.

## Limitations
No accompaniment separation, trained VAD, lyric recognition, phoneme alignment, CTC training, lip-sync inference, or video rendering. Real audio decode, iPhone Safari performance, file download behavior, and downstream DH-65 training with a real multi-speaker corpus remain REQUIRES TEST.

## Verification
Twelve Node 22 tests pass, covering resampling, Log-Mel frame shape, finite output, rights/annotation gates, segment limits, source hashing, and DH-65 sample packaging. Test fixtures are synthetic; this is not a quality evaluation on real singing.
