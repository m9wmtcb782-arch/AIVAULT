# DH-68 — Mandarin lyric / phone bridge

DH-68 bridges the DH-38 pronunciation resolver to the DH-65 phone inventory through an explicit caller-supplied symbol map. It compiles supplied Mandarin Hanzi lyrics into a phone target sequence suitable for reviewed CTC training labels. Missing characters, ambiguous polyphones, absent phone mappings, and unhandled non-Hanzi symbols remain unresolved; no pronunciation is guessed.

It also ranks a bounded list of caller-supplied lyric candidates against DH-67 recognized phone candidates using phone edit distance and the acoustic score as a tie-breaker. This is candidate matching, not unrestricted lyric transcription, and its similarity score is not a calibrated probability.

The production DH-38 lexicon remains intentionally empty unless independently reviewed entries are added. Tests use synthetic fixtures only. Human review and verified data provenance remain required.
