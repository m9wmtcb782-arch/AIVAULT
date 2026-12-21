# DH-53 — Native Singing/Lyric Prosody Bridge

DH-53 joins an existing DH-47 forced-alignment result with DH-49 singing-analysis frames by time overlap. It attaches per-phone pitch summaries, voiced-frame ratio, vibrato-frame ratio, accompaniment-risk heuristic, and overlapping note-event fragments.

## API

buildDH53SingingLyricProsody(alignment, singingAnalysis)

Both inputs must carry the expected schema and the same normalized source audio SHA-256. The bridge preserves every DH-47 segment, including segments with no overlapping singing frames.

## Interpretation boundary

This is a data integration layer, not a new recognizer or aligner. It does not change DH-47 phone boundaries. DH-49 F0 may track instruments in the mixed recording; vibrato and accompaniment risk remain heuristic. No vocal separation, ASR, speaker identification, lyric correction, or face animation.

CPU-only; no pretrained weights, paid API, network access, upload, CUDA, Supabase or workflow changes. Synthetic tests only; real-song evaluation remains REQUIRES TEST.
