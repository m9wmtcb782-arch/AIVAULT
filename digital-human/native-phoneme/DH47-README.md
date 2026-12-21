# DH-47 — Native Phone Sequence Decoder

AIVAULT-authored CPU Viterbi bigram decoder. It learns start and phone-to-phone transition probabilities from approved, consent-confirmed DH-39 annotations whose usage scope includes training. It accepts frame-level candidate scores such as DH-46 output and produces a phone path plus frame-resolution segments.

No official model, pretrained weights, ONNX, external API, CUDA, or paid service is used.

## API
- `trainDH47TransitionsFromManifest(manifest, { smoothing })`
- `decodeDH47PhoneSequence(model, frames)`

Frame input:
`[{ centerMs, candidates: [{ phone, score }] }]`

## Limits
Not CTC, ASR, forced alignment, transcript decoding, tone/syllable modeling, or singing recognition. Scores are treated as emissions; the output timing is estimated from frame centers and median frame hop. The corpus must contain approved rights-cleared phone sequences. Real-corpus quality remains NOT VERIFIED.
