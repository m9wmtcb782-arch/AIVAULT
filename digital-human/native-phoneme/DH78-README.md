# DH-78 — Human audio-pair review ledger

DH-78 defines an append-only event contract for human review of DH-76 candidate pairs. It is the data/consensus layer for a future browser workbench, not a user interface.

Each event records pair/reviewer/review IDs, UTC timestamp, label (DUPLICATE, NOT_DUPLICATE, UNCERTAIN), two audio asset IDs and SHA-256 values, one shared source-performance group ID for DUPLICATE, or two distinct source-performance group IDs for NOT_DUPLICATE, DH-76 feature-contract ID, and rationale. Events are validated and frozen; prior events are not updated or deleted.

Consensus requires two distinct reviewers. Matching binary labels resolve; disagreement requires adjudication; one review or uncertainty is not exported as a binary label. Source-group disagreement blocks DH-77 export. The caller supplies the DH-76 distance; DH-78 does not calculate audio features.

No audio is uploaded, stored, streamed, or played. Asset IDs are references only. Authentication, reviewer authorization, durable append-only storage, audit signatures, access control, and browser playback UI are NOT IMPLEMENTED. Reviewer IDs are not authenticated identities.

Six Node tests are authored; NOT RUN on this branch. No real audio, human annotations, browser UI, or iPhone validation. No production training or corpus-readiness decision is modified.
