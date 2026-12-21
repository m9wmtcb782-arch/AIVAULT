# AIVAULT Digital Human — DH ID Registry (Audit Draft)

**Registry status: AUDIT IN PROGRESS — NOT YET CANONICAL**  
**Audited main branch:** `5f3509ceae564157f7d80e63d75ea33409544fe5`  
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
| DH-81 | Local GLB animation and audio-clock playback verifier | `DH81-README.md`, `dh81-glb-animation-playback.html`, `dh81-glb-animation-playback-browser-smoke.spec.mjs` |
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
| DH-74 | #406, #416, #413 | real Dark Star GLB playback verification; speaker-diverse corpus readiness gate; known-phoneme aligner |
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

### Patch-level shared-path scan: DH-65 through DH-80 and integration PRs

Changed-file metadata was fetched for the duplicate-title and integration PR groups. These are confirmed path overlaps; code diffs still require semantic integration review before any merge.

| Shared path | PRs touching the path | Risk |
|---|---|---|
| `DH65-README.md` | #394, #398 | two distinct DH-65 CTC implementations share one README |
| `dh65-ctc-singing-recognizer.mjs` | #394, #415 | #415 validation branch also edits the recognizer owned by #394 |
| `DH66-README.md` | #397, #401 | inference and CPU trainer share one README |
| `DH67-README.md` | #399, #403 | beam decoder and inference runtime share one README |
| `DH68-README.md` | #400, #408 | Mandarin lyric bridge and CTC sequence compiler share one README |
| `DH73-README.md` | #407, #415 | PCM corpus compiler and reference-validation work share one README |
| `DH74-README.md` | #406, #416 | GLB playback verification and corpus readiness gate share one README |
| `DH75-README.md` | #413, #418, #420 | CTC acoustic bridge, training readiness and audio-clock playback share one README |
| `DH76-README.md` | #413, #423 | CTC beam decoder and audio-duration integrity share one README |
| `DH77-README.md` | #413, #424 | CTC loss/gradient and continuous audio-clock verification share one README |
| `DH78-README.md` | #413, #428 | CTC sequence trainer and pause/resume clock verification share one README |
| `DH79-README.md` | #413, #429 | CTC checkpoint integrity and 30-second playback drift regression share one README |
| `.github/workflows/dh75-audio-clock-verification.yml` | #420, #423, #424, #428, #429 | five PRs modify the same workflow |
| `dh75-audio-clock-playback-browser-smoke.spec.mjs` | #420, #423, #424, #428, #429 | five PRs modify the same browser smoke spec |
| `dh75-audio-clock-playback.html` | #420, #423 | playback page changed by two stacked PRs |

### Integration/dependency observations

- #383 modifies `.github/workflows/dh-native-mandarin-tests.yml` while adding a DH-72 human-review workbench; #414 is a separate DH-72 gap-aware alignment pipeline. They share the legacy ID but no same changed path in the fetched file lists.
- #406 changes `dh59-browser-smoke.spec.mjs`; #417 also changes that same spec.
- The #420 → #423 → #424 → #428 → #429 audio-clock chain is not five independent feature branches: all five touch the same workflow and browser smoke spec. Integrate as one reviewed stack or coordinate explicit ownership of the shared files; do not merge independently.
- #413's README files DH-75 through DH-79 overlap with separate playback PRs, even though implementation modules differ. Consolidate README descriptions; do not use last-writer-wins edits.

**Coverage:** this scan covers the fetched DH-65 through DH-80 collision groups, not every open DH PR. Same-path overlap is confirmed from changed-file metadata; semantic compatibility remains NOT VERIFIED until the full diffs are reviewed.

### Dependency-chain review: patch semantics and synthetic-test boundary

A second pass fetched the actual PR metadata and shared-file patches for the key overlap groups.

#### CTC DH-65 / DH-73 validation chain

- #415 is explicitly stacked on #394: its base is branch `feat/aivault-dh65-ctc-singing-recognizer` at `7ef4936eb5dc65960eb28f5fa0b063acc2b25e9b`, the exact head of #394 at inspection time. Therefore the same-file touch on `dh65-ctc-singing-recognizer.mjs` is a deliberate downstream extension, not two unrelated parallel edits.
- #394 introduces the CTC recognizer/training implementation and checkpoint helpers; #415 adds a public CTC sequence diagnostic wrapper to that same module, plus DH-73 reference validation and speaker-split audit.
- Merge order must preserve #394 before #415. Do not merge #415 directly to main or rebase it as if it were standalone.
- #394/#415 are still Draft and unmerged. Training correctness, real corpus provenance, singing-domain accuracy and independent rights verification remain NOT VERIFIED; declaration-based rights gates do not establish legal rights by themselves.

#### Audio-clock DH-75 to DH-79 chain

The fetched PR metadata confirms an explicit stacked dependency sequence:
- #420 base = DH-74 playback-test branch.
- #423 base = #420 head.
- #424 base = #423 head.
- #428 base = #424 head.
- #429 base = #428 head.

The shared workflow and smoke-test edits are cumulative stack changes, not accidental unrelated collisions. Preserve this exact dependency order. Do not merge a child before its parent; do not combine the five workflow versions by copying one branch over another.

The browser smoke suite builds its own minimal GLB and one-second generated sine-wave WAV fixture in test setup. DH-77 loops that one-second synthetic WAV for 30 seconds; it does not demonstrate 30 seconds of real singing, a real singer recording, or a production session. DH-78 pause/resume and DH-79 drift checks are browser-clock regressions against that fixture. The test's generated GLB also contains synthetic morph-target geometry, not proof of accurate Dark Star facial animation on an actual user recording.

#### Merge gate

Before promoting either stack:
1. Verify each PR's exact current head and parent base again.
2. Run the complete stack CI from the final child head and confirm the run SHA matches that head.
3. Inspect test output and confirm all fixtures are clearly marked synthetic.
4. Separately test the tracked production GLB and user-provided rights-cleared real audio in browser and iPhone Safari; those results are currently REQUIRES TEST.
5. Do not merge or deploy based on synthetic browser tests alone.


### CTC model/data audit: DH-65 vs DH-78/DH-80

The implementation files were inspected directly at their current PR heads.

#### DH-65 (PR #394, with #415 stacked on top)
- This is an actual trainable CPU frame MLP with CTC forward/backward, gradients, greedy decoding and an in-memory checkpoint envelope. It is not merely an adapter.
- It consumes caller-supplied LOG_MEL feature frames and human-reviewed phone sequences. It does not consume raw audio and has no acoustic feature extractor in this module.
- The only included training fixture has exactly three synthetic recordings from three speakers, one speaker per train/validation/test partition, 8-dimensional hand-authored features, and a two-phone inventory. It proves a tiny code path only.
- `realCorpusVerified:false` is explicit. No trained model artifact, real singing corpus, independent rights verification, held-out-singer accuracy, or production inference result is established by this PR.
- The checkpoint SHA-256 detects payload tampering; it does not prove where training data came from, who trained the model, or whether it is accurate.

#### DH-78 / DH-80 (PR #413)
- DH-78 is also a real in-memory CPU CTC frame MLP trainer, but it is a separate implementation/architecture contract from DH-65. DH-78 uses the 46D DH42/DH49/DH45 feature vector and CTC gradients from DH-77.
- DH-80 connects caller-provided local 16 kHz mono PCM to that feature pipeline and then invokes DH-78. This is a local training path, not a pre-trained model package.
- The DH-80 SHA-256 is caller-attested: the code compares the supplied hash string with the manifest but does not independently compute a hash over the original audio bytes or PCM. The code itself states this limitation.
- The PR #413 end-to-end integration fixture generates the same deterministic sine-wave PCM pattern for every sample, while assigning different manifest hashes and speaker IDs. It is explicitly synthetic and cannot establish speaker discrimination, phone recognition, singing accuracy, or real-data generalization.
- The three-speaker minimum can produce exactly one speaker in each of train/validation/test. The tests exercise this minimum; they do not establish statistically useful evaluation power.
- DH-78 checkpoints are created by the DH-79 serializer in the integration path; the training API itself returns an in-memory model. Digest verification establishes payload integrity only, not provenance or accuracy.
- DH-75 consumes a supplied human-reviewed phoneme sequence and converts CTC outputs into alignment scores. It explicitly reports `automaticLyricRecognition:false` and requires human review.

#### Current capability boundary

| Capability | Evidence status |
|---|---|
| CPU CTC training algorithm implemented | CONFIRMED in code |
| Synthetic test fixtures execute training/inference paths | CONFIRMED by authored tests; exact latest CI evidence must be checked per head |
| Real approved singing corpus supplied and trained | NOT VERIFIED |
| Real held-out singer phone error rate | NOT VERIFIED |
| Automatic lyric transcription from raw singing | NOT IMPLEMENTED / NOT CLAIMED |
| Known-phoneme candidate alignment | Implemented as a human-review candidate path |
| Model checkpoint integrity | Implemented; does not establish provenance or accuracy |
| Real singer recording + Dark Star GLB + iPhone Safari end-to-end | REQUIRES TEST |

**Recommended engineering gate:** before describing this as a singing-recognition engine, require a consent-reviewed corpus with enough distinct singers and recordings per split, independently computed audio hashes, a non-duplicated content audit, explicit train/validation/test phone error metrics (including per-speaker results), baseline comparisons, and a frozen checkpoint whose provenance and evaluation report are bound to its digest. Keep automatic transcription out of the product claim until a separately validated text/G2P layer exists.


### Shared-path conflicts

- #383 changes the existing `.github/workflows/dh-native-mandarin-tests.yml` and adds the DH-72 workbench.
- #420, #423, #424, #428 and #429 form the stacked audio-clock chain and touch `.github/workflows/dh75-audio-clock-verification.yml` and/or its shared playback workbench and browser smoke spec.
- #406 and #417 both modify `digital-human/native-phoneme/dh59-browser-smoke.spec.mjs`.
- #415 also modifies the DH-65 recognizer implementation while carrying a separate DH-73 label.

### Related exact-head test evidence

- PR #413 head `9db8448088b93531e129ef3c4f58a1c5f143e549`: native Mandarin workflow run `50743101793` SUCCESS. Its Node regression step uses the full native-phoneme test glob; DH-40, DH-59, DH-65, DH-71 and DH-51 browser smoke steps passed. Synthetic tests only.
- PR #429 head `09b37012c08e0dddc54eceb595c9c9171683e8d3`: audio-clock workflow run `50743119401` SUCCESS. DH-73 exporter tests passed; DH-74 real Dark Star GLB playback passed in Chromium; DH-75/76/77/78/79 playback and 30-second drift tests passed in Chromium and WebKit. Audio and animation fixtures are synthetic.

These passing test runs do not resolve the numbering or merge-dependency conflicts.

## 5. Provisional reconciliation plan (not yet applied)

1. Preserve all existing mainline IDs DH-81, DH-82, and DH-84–DH-86.
2. Treat #413's CTC chain as a separate workstream from the audio-clock playback chain. Its DH-79 checkpoint identity must not be confused with #429's DH-79 timing regression.
3. Review #406 as a possible additional verification stage for the existing DH-81 GLB playback feature rather than assuming it owns a new DH-74 identity. This is a proposal only; no PR has been changed.
4. Review #416 and #418 as CTC corpus/training prerequisites, then reconcile their IDs and stack with #413 before merging any of them.
5. The audio-clock chain #420 → #423 → #424 → #428 → #429 requires a new, collision-free sequence or stable feature-slug identifiers. Do not assign replacement numbers until every open PR and branch using higher numbers has been inventoried.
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

This audit is documentation-only. It does not change implementation code, workflows, deployment behavior, Supabase, user data, or other repositories. Update this registry only after inspecting the relevant mainline commit and all affected open PR patches.