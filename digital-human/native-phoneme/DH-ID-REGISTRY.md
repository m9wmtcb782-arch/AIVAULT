# AIVAULT Digital Human — DH ID Registry (Audit Draft)

**Registry status: AUDIT IN PROGRESS — NOT YET CANONICAL**  
**Audited main branch:** `f4529aade245dbcbc5b3c343c88c6573cd55bf66`  
**Scope:** first-base repository `m9wmtcb782-arch/AIVAULT` only.

This file is a conflict-control record. It does not renumber, close, merge, or rewrite any existing PR. A numeric DH label alone is currently insufficient to identify one unique feature.

## 1. Registry rules proposed for adoption

1. A feature's stable identity must be a composite key: `DH-<legacy-number>-<feature-slug>`. The numeric label remains a historical alias until its ownership is reconciled.
2. A DH number is not considered free merely because no matching README exists on `main`. Open PRs, stacked branches, test workflows, browser specs, and existing mainline files must all be checked.
3. One feature owns each canonical README, implementation module, test module, browser spec, and workflow path. Shared integration files require explicit coordination and review of the combined diff.
4. Stacked PRs must be evaluated in dependency order. A green check on a child branch does not prove that its parent chain can be merged cleanly into `main`.
5. No PR is merged solely to resolve a number collision. Preserve distinct implementations until their behavior and dependencies have been reviewed.
6. A registry entry must state: stable slug, legacy DH label, implementation path, owner PR or mainline commit, dependencies, test evidence, limitations, and status.
7. `PASS` refers only to the exact tested commit and named test scope. Synthetic fixtures must never be described as real-corpus accuracy or production validation.

## 2. Mainline IDs confirmed by file inventory

These entries already exist on the audited `main` and are not available for reassignment without an explicit migration.

| Legacy ID | Mainline feature | Mainline evidence |
|---|---|---|
| DH-81 | Local GLB animation/audio-clock verifier; real pinned Dark Star GLB smoke; decoded-duration gate; pause/resume freeze; 30-second loop drift | `DH81-README.md`, `dh81-glb-animation-playback.html`, `dh81-glb-animation-playback-browser-smoke.spec.mjs`; PRs #434, #435, #437, #443 |
| DH-82 | Playback clock drift and frame cadence profiler | `DH82-README.md`, `dh82-playback-clock-profiler.mjs` |
| DH-84 | DH-82 profiler integration in local GLB playback UI | `DH84-README.md` |
| DH-85 | Local audio/video and avatar A/B comparison evidence | `DH85-README.md` |
| DH-86 | Final human performance review and release-evidence gate | `DH86-README.md` |

DH-83 is not present in the audited mainline directory inventory. PR #413 proposes DH-83 as a phone-duration prior compiler; it remains an open Draft PR and is not yet a mainline assignment.

## 3. Mainline already contains legacy-number reuse

The current mainline file inventory itself demonstrates why a bare number cannot serve as a unique feature key:

| Legacy label | Distinct mainline artifacts observed |
|---|---|
| DH-48 | checkpoint integrity; DH-48→DH-56 candidate preview adapter; compatibility audit; native CTC core; native viseme bridge |
| DH-51 | singing dynamics analysis; local training workbench |
| DH-56 | facial rig controls; morph-target runtime; Mandarin candidate map/profile map |

These artifacts must be catalogued by stable feature slug. This audit does not assert that every same-number artifact is interchangeable or belongs to one implementation.

## 4. Open PR collision ledger (snapshot)

The following conflicts were confirmed from the open PR inventory and inspected PR descriptions/patches on 2026-12-21.

| Legacy ID | Competing PRs | Distinct meanings |
|---|---|---|
| DH-65 | #394, #398 | singing phone recognizer; CTC forward-backward core |
| DH-66 | #397, #401 | CTC phone inference; CPU CTC sequence trainer |
| DH-67 | #399, #403 | CTC beam decoder; CTC inference runtime |
| DH-68 | #400, #408 | Mandarin lyric-to-phone bridge; CTC sequence compiler |
| DH-72 | #383, #414 | human phoneme review workbench; gap-aware singing alignment pipeline |
| DH-73 | #407, #415 | local PCM CTC corpus compiler; CTC reference validation and speaker-split audit |
| DH-74 | #416, #413 | speaker-diverse corpus readiness gate; known-phoneme aligner. #406 was closed as superseded by mainline DH-81 real-GLB verification in #443. |
| DH-75 | #418, #420, #413 | CTC training readiness integration; local audio-clock playback workbench; CTC acoustic posterior/alignment bridge |
| DH-76 | #423, #413 | audio-duration integrity gate; CTC prefix beam decoder |
| DH-77 | #424, #413 | continuous audio-clock playback verification; CTC loss/gradient core |
| DH-78 | #428, #413 | audio pause/resume clock verification; CPU CTC sequence trainer |
| DH-79 | #429, #413 | 30-second audio-clock drift regression; checkpoint integrity/inference adapter |

### Broader open-PR title scan (preliminary; 2026-12-21)

A complete paginated GitHub Open PR listing returned **179 open PRs**, of which **128 titles mention a DH ID**. This is a title/branch inventory, not a full patch-level ownership audit. Repeated labels below are additional collision signals requiring per-PR changed-file and dependency inspection; same-number titles alone do not prove identical paths or incompatible implementations.

| Legacy ID | Open PRs with repeated title labels | Preliminary observation |
|---|---|---|
| DH-09 | #165, #166 | ONNX graph inspector; MoveNet CPU runtime candidate |
| DH-42 | #206, #215 | CPU spectrum/acoustic feature core; workbench integration |
| DH-44 | #212, #219 | Mandarin pronunciation model; Web Worker chunked audio analysis |
| DH-45 | #216, #217, #221, #231 | acoustic baseline/evaluator/core/model evaluation; beat timeline estimator |
| DH-46 | #218, #220, #222, #226, #233 | acoustic model/forced aligner, CTC loss, GRU runtime, lyric/syllable timeline |
| DH-47 | #223, #227, #232, #242 | CTC acoustic trainer, phone decoder, GRU trainer, training-frame compiler |
| DH-48 | #229, #230, #239, #251, #265 | CTC MLP, phoneme-to-viseme bridge, GRU checkpoint integrity, CPU phoneme trainer, CTC training |
| DH-49 | #234, #236, #238, #244, #263, #276 | mini-batch CTC, singing articulation/analysis, PCM-to-GRU, temporal context |
| DH-50 | #240, #241, #243, #250, #268, #280 | CTC beam search, alignment evaluation, stereo decomposition, browser audio ingest, phone decoders |
| DH-51 | #245, #247, #273, #287 | singing dynamics, lip-sync pipeline, phone duration model, tone/melody separation |
| DH-52 | #248, #281, #294 | speaker/range evaluation, singing duration adapter, contour events |
| DH-53 | #260, #267, #285, #306 | singing/lyric prosody bridge, performance optimization, note-to-syllable bridge, alignment bridge |
| DH-54 | #266, #277, #283, #293, #310 | timeline fusion, alignment evidence, benchmark evaluator, F0/note candidates |
| DH-55 | #275, #289, #296, #299, #315 | provenance hardening, manual review ledger, benchmark workbench, three-layer sync, note-to-syllable map |
| DH-56 | #286, #295, #300, #302, #305, #326, #338 | facial controls, reviewed-viseme integration, corpus/timing audits, vowel sustain, calibration |
| DH-57 | #284, #304, #312, #330, #337 | expression/blink runtime, viseme audit, morph binding, note decision ledger, DH-57/58 integration |
| DH-58 | #288, #309, #325 | unified face controller; audio/viseme clock synchronization |
| DH-59 | #319, #332, #339 | browser viseme driver, sub-frame interpolation, morph-target binding |
| DH-60 | #323, #351 | configurable viseme adapter; Dark Star GLB morph mapping |
| DH-61 | #331, #354, #357 | landmark morph builder, GLB runtime test, live facial pipeline |
| DH-62 | #316, #333, #368 | integrated singing benchmark, GLB morph export, audio-clock lip-sync |
| DH-63 | #327, #328 | rights-cleared separation benchmark manifest; explainable singing diagnostics |

The scan also found mixed-label titles: PR #337 references DH-57/58 and DH-18/20 contracts; PR #403 is titled DH-67 while its description/title prefix identifies DH-66 work. These require metadata/patch inspection rather than automatic renumbering.

**Coverage limitation:** this is a snapshot of open PR titles and branch metadata. It does not enumerate every branch without an open PR, closed PR, or every changed-file collision. Do not treat it as canonical assignment or authorization to renumber, close, or merge anything.

### Patch-level shared-path scan: DH-45 through DH-62 duplicate-title groups

Changed-file metadata was fetched for the duplicate-title PR groups in this range. The following exact paths are touched by more than one PR. This is a confirmed file-ownership collision signal; it does not by itself establish that the edits are incompatible, so the actual diffs still need a three-way integration review.

| Shared path | PRs touching the path |
|---|---|
| `.github/workflows/dh-native-phonetic-tests.yml` | #216, #217, #222, #223, #226, #229, #232, #234, #239, #240, #244, #245, #248, #250 |
| `.github/workflows/dh47-native-sequence-tests.yml` | #227, #265 |
| `digital-human/native-phoneme/DH45-README.md` | #216, #217, #221, #231 |
| `digital-human/native-phoneme/DH46-README.md` | #218, #220, #226, #233 |
| `digital-human/native-phoneme/dh40-annotation-workbench.html` | #218, #231 |
| `digital-human/native-phoneme/DH47-README.md` | #227, #230, #232, #242 |
| `digital-human/native-phoneme/DH48-README.md` | #230, #239, #251 |
| `digital-human/native-phoneme/DH49-README.md` | #238, #244, #263, #276 |
| `digital-human/native-phoneme/DH50-README.md` | #241, #243, #250, #268, #280 |
| `digital-human/native-phoneme/DH51-README.md` | #247, #273, #287 |
| `digital-human/native-phoneme/DH52-README.md` | #281, #294 |
| `digital-human/native-phoneme/DH53-README.md` | #260, #285 |
| `digital-human/native-phoneme/dh53-singing-lyric-prosody-bridge.mjs` and `.test.mjs` | #260, #267 |
| `digital-human/native-phoneme/DH54-README.md` | #277, #283, #293, #310 |
| `digital-human/native-phoneme/DH55-README.md` | #289, #296, #299 |
| `digital-human/native-phoneme/DH56-README.md` | #295, #300, #302, #305, #326, #338 |
| `digital-human/native-phoneme/DH57-README.md` | #284, #304, #330, #337 |
| `digital-human/native-phoneme/DH58-README.md` | #288, #309, #337 |
| `digital-human/native-phoneme/DH59-README.md` | #319, #339 |
| `digital-human/native-phoneme/dh60-dark-star-morph-map.mjs` and `.test.mjs` | #351, #368 |
| `digital-human/native-phoneme/DH61-README.md` | #331, #354 |
| `digital-human/native-phoneme/DH62-README.md` | #316, #333, #368 |

Coverage note: this patch-level scan covers the repeated-title PR groups DH-45 through DH-62, not every open DH PR or all PRs outside those groups. PRs may also overlap through dependencies without sharing a path. The list must be refreshed before any merge decision.

### Shared-path conflicts

- #383 changes the existing `.github/workflows/dh-native-mandarin-tests.yml` and adds the DH-72 workbench.
- #420, #423, #424, #428 and #429 form the stacked audio-clock chain and touch `.github/workflows/dh75-audio-clock-verification.yml` and/or its shared playback workbench and browser smoke spec. Their distinct timing/duration/loop/pause behaviors are now covered in mainline DH-81 by #434, #435 and #437; these stacked PRs are marked superseded and should not be merged independently.
- Historical shared-file collision: #406 and #417 both touched `digital-human/native-phoneme/dh59-browser-smoke.spec.mjs`. #406 was closed as superseded by #443; #417 is already merged.
- #415 also modifies the DH-65 recognizer implementation while carrying a separate DH-73 label.

### Related exact-head test evidence

- PR #413 latest head `683577776ddec55253159ce1f8e601f083e15826`: native Mandarin workflow run `50748325483` SUCCESS; Node regression 486/486, DH-40, DH-59 (3/3), DH-65 (2/2), DH-71 and DH-51 browser smoke passed. Despite green CI, GitHub reports `mergeable: false`; compare currently shows 108 commits ahead and 1 behind. Do not merge until a clean mainline rebase/rebuild is completed.
- PR #434: DH-81 30-second loop drift test merged; exact-head browser 5/5 PASS, DH-82 Node 2/2 PASS.
- PR #435: DH-81 decoded-audio duration integrity merged; exact-head browser 6/6 PASS, including matching-hash/mismatched-duration audio rejection and unload.
- PR #437: DH-81 pause/freeze/resume test merged; exact-head browser 7/7 PASS.
- PR #443: DH-73 safe meshopt fallback support and DH-81 actual pinned Dark Star GLB browser test merged; exact-head Node 399/399 and DH-81 browser 8/8 PASS. The timeline/approval envelope and WAV are synthetic; the GLB asset and renderer are real.
- PR #449: DH-75→DH-48 candidate bridge merged; exact-head Node 399/399 PASS and full DH-40/DH-59/DH-65/DH-71/DH-51 browser smoke PASS. Its DH-75-shaped fixture is synthetic; it does not establish real-song accuracy.

These passing test runs do not resolve the remaining CTC branch divergence or prove real singing accuracy.


## 4A. Additional feature-slug workstreams — audio duplicate review (2026-12-21)

These are distinct feature identities, not reassignment of the legacy numbers. Their README files use feature-specific names so they do not overwrite mainline CTC, playback, or profiler READMEs.

| Stable feature identity | PR | Implementation/test | Depends on | Verification |
|---|---:|---|---|---|
| `DH-76-audio-duplicate-candidate-review` | #436 | `dh76-audio-duplicate-candidate-review.mjs` | DH-75 training-readiness branch | 8 synthetic Node tests authored; NOT RUN |
| `DH-77-duplicate-threshold-calibration` | #468 | `dh77-duplicate-threshold-calibration.mjs` | #436 | 8 synthetic Node tests authored; NOT RUN |
| `DH-78-audio-pair-annotation-workbench` | #469 | `dh78-audio-pair-annotation-workbench.mjs` | #468 | 13 synthetic Node tests authored; NOT RUN |
| `DH-79-browser-audio-pair-workbench` | #470 | `dh79-audio-pair-annotation-workbench.html` | #469 | Playwright smoke authored; NOT RUN |
| `DH-80-human-adjudicator` | #471 | `dh80-human-adjudicator.mjs` | #470 | 7 synthetic Node tests authored; NOT RUN |
| `DH-81-annotation-quality-audit` | #472 | `dh81-annotation-quality-audit.mjs` | #471 | 15 synthetic Node tests authored; NOT RUN |
| `DH-82-dh77-calibration-readiness-gate` | #474 | `dh82-dh77-calibration-readiness-gate.mjs` | #472 | 13 synthetic Node tests authored; NOT RUN |

### Exact-source-hash review boundary

DH-76 distinguishes `EXACT_SOURCE_HASH_MATCH` from `DTW_FEATURE_DISTANCE`. Exact-hash cases use the DH-78 `SHA256_EXACT_V1` human-review record and are excluded from DH-77/DH-82 DTW threshold calibration. DH-80 may resolve a pending exact-hash case only to `SAME_PERFORMANCE`. DH-81 preserves candidate kind and source distance. DH-82 requires its DH-81 report to cover exactly the DTW calibration plus holdout pair set, so unrelated exact-hash reviews cannot inflate threshold-quality metrics.

### Branch and merge status

The current dependency chain is #436 → #468 → #469 → #470 → #471 → #472 → #474. Each child branch compares ahead of, and not behind, its current feature parent. All remain Draft and unmerged. Exact-head Actions runs were not found for the new feature branches; Node/Playwright tests are authored but NOT RUN. No real labelled corpus, calibrated production threshold, or real audio accuracy is claimed.

Superseded earlier PRs #438, #439, #441, #444, #446, and #463–#467 were closed without merging after branch/README collision corrections. This section records stable slugs and dependencies only; it does not declare the IDs canonical or authorize a merge.

## 5. Provisional reconciliation plan (not yet applied)

1. Preserve all existing mainline IDs DH-81, DH-82, and DH-84–DH-86.
2. Treat #413's CTC chain as a separate workstream from the audio-clock playback chain. Its DH-79 checkpoint identity must not be confused with #429's DH-79 timing regression.
3. PR #406's real pinned-GLB exporter/playback work is now integrated into the existing DH-81 path by #443; #406 is closed as superseded. Do not create a separate DH-74 identity for that verifier.
4. Review #416 and #418 as CTC corpus/training prerequisites, then reconcile their IDs and stack with #413 before merging any of them.
5. The audio-clock stack #420 → #423 → #424 → #428 → #429 is superseded by DH-81 mainline coverage from #434/#435/#437. Do not renumber or merge those duplicate playback pages/workflows; preserve their branches for audit until all dependent PRs are reviewed.
6. Do not reserve DH-87 or later numbers yet. The full open-PR and branch inventory has not been exhaustively reconciled.

## 6. Merge gate checklist

A PR may be considered for merge only after all applicable checks are satisfied:

- [ ] Stable feature slug and DH ID recorded here.
- [ ] No competing PR or mainline artifact owns the same stable identity.
- [ ] Base branch is current and the dependency chain is explicit.
- [ ] Changed-file ownership and shared workflow/browser-spec diffs reviewed.
- [ ] Exact-head required CI is green.
- [ ] Synthetic tests and real-data/device tests are clearly distinguished.
- [ ] No deploy workflow, Supabase/RLS, second-base, paid API, or agent-role/function changes outside the approved scope.
- [ ] Rollback method is documented.

## 7. Change control

This audit update is documentation-only. It records mainline merges #434/#435/#437/#443/#449 and the superseded #406 playback branch; it does not change implementation code, workflows, deployment behavior, Supabase, user data, or other repositories. Update this registry only after inspecting the relevant mainline commit and all affected open PR patches.