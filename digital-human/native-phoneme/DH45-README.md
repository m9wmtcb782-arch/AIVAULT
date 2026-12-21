# DH-45 — Native CPU beat and timeline estimator

- Consumes DH-42/DH-44 spectral-flux frames.
- Estimates beat interval/BPM and phase using novelty autocorrelation and phase scoring.
- Exposes onset candidates, confidence, and alternative BPM candidates.
- Deliberately does not infer meter/downbeats, lyrics, phonemes, or visemes.
- No third-party weights, network, paid API, upload, backend, or Supabase dependency.
- Estimates are provisional; half/double-time and syncopation ambiguities require review.
- Synthetic tests do not establish real music accuracy. Real recordings and iPhone Safari remain REQUIRES TEST.
