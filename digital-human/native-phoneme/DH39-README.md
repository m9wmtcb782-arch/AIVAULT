# DH-39 — AIVAULT Native Speech Corpus

Status: corpus schema and validation library only. No audio samples are included or collected.

## Goals
- Establish a versioned metadata format for original AIVAULT speech and singing recordings.
- Require explicit rights/consent declarations and traceable annotation provenance.
- Store audio SHA-256, technical metadata, pseudonymous speaker IDs, transcript, and time-aligned phone labels.
- Reject invalid intervals, overlaps, missing tone labels, unreviewed approvals, and duplicate sample IDs.
- Keep the dataset empty until real recordings and evidence are supplied and reviewed.

## Privacy and rights
- Use pseudonymous speaker IDs; do not place names, email addresses, phone numbers, or addresses in identifiers.
- Do not ingest third-party recordings unless their reuse and model-training rights are established.
- Consent must explicitly cover the intended use, including model training if applicable. A metadata flag alone is not legal proof.
- The validator is a technical gate, not legal advice or proof of rights.

## Annotation unit
Each unit has start/end milliseconds, text, phone label, Mandarin tone 1–5, and confidence. This initial schema is intentionally conservative and does not yet represent all singing phenomena such as melisma, breath, vibrato, or overlapping voices.

## Local test
```sh
node --test digital-human/native-phoneme/dh39-corpus-schema.test.mjs
```

## Limitations
- No recorder, upload, audio decoder, ASR, acoustic model, or training loop is implemented.
- Confidence is annotator-supplied, not model-calibrated.
- Corpus data remains empty; tests use synthetic fixtures only.
