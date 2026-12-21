# DH-79 — Browser audio-pair annotation workbench

## Purpose
Adds a browser-based, local-only A/B audio comparison interface on top of the DH-78 annotation contract. It is designed to create reviewed pair labels for later DH-77 validation.

## Included
- Local file loading for two audio samples, Web Audio decode, SHA-256 digests, and waveform display.
- A/B audio players and a synchronized playback action.
- Pair metadata entry for DH-76 distance and feature-contract identifier.
- Two distinct reviewer IDs, separate rationales, and one independent label per reviewer.
- Uses DH-78 `createDh78Annotation`, `adjudicateDh78Pair`, and `exportDh78LabelledPair` directly. DH-80 adds an explicit third-party adjudicator path for disputed/uncertain decisions.
- Exports an audit JSON and a DH-77 candidate JSON only when DH-78 unanimity and provenance group requirements pass.

## Data and privacy boundaries
- Audio is processed locally in the current browser tab; no upload, network request, backend, or database is used by this page.
- Audio object URLs and decoded samples are held in browser memory and released when the user clears the session or closes the tab.
- Reviewer IDs, sample IDs, distance, feature contract, and source-performance group IDs are caller-entered. This page does not authenticate reviewers or independently verify provenance.
- The page does not compute DH-76 LOG_MEL features or DTW distance. The distance must be supplied from the existing DH-76 process.
- Source-group identifiers are supplied by a human provenance review; the export is still marked as a DH-77 candidate and must pass DH-77 validation.

## Important limitation
DH-78 only allows unanimous two-reviewer labels to become export-eligible. Disagreement or uncertainty remains pending; this page does not implement adjudicator override, identity management, durable audit history, blind review enforcement, multi-user collaboration, or server persistence.

## Verification
- Browser UI and module wiring authored.
- Node unit tests and browser smoke tests: NOT RUN.
- iPhone Safari, real audio formats, long-file memory behavior, and actual reviewer usability: NOT VERIFIED.
- No Supabase schema or RLS changes, no paid services, no GitHub Actions workflow changes, and no second-base repository changes.
