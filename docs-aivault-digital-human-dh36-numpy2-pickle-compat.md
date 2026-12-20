# DH-36 — NumPy 1.x/2.x Restricted Pickle Compatibility

## Defect
The DH-29 converter registered both historical NumPy pickle module paths by directly accessing np.core.multiarray. Under NumPy 2.x this deprecated alias can emit warnings, even when the pickle references the legacy module path.

## Correction
Resolve the active implementation once:
- Prefer np._core.multiarray on NumPy 2.x.
- Fall back to np.core.multiarray on NumPy 1.x.
- Map both historical pickle module names to the same active _reconstruct and scalar functions.

The restricted unpickler still allows only the existing explicit NumPy globals. No new global is permitted, and arbitrary pickle globals remain blocked.

## Tests
Adds checks that both legacy and new pickle module paths resolve to the selected active NumPy implementation. Existing safe roundtrip and unapproved-global rejection tests remain in place.

## Verification boundary
Tests are authored but NOT RUN for this PR. This is a compatibility adjustment, not proof that the four official pickles have been downloaded, safely converted, or accepted by the converter.

No model assets, paid services, CUDA, Supabase, secrets, roles, Actions workflows, existing UI, or second-base files changed.

## Integration audit corrections

- The DH-30 loader fix is also applied on this DH-36 branch: the original checkpoint file SHA-256 remains `sourceCheckpointSha256`; it is no longer passed as the converted runtime `weightsSha256`.
- Runtime converted-weight SHA-256 remains null until a canonical hash of the converted tensor payload is explicitly computed and verified.
- Loader regression tests assert the source hash is preserved separately and the runtime weight hash remains null.
- The synthetic loader fixture now uses the upstream BOS token `시` (not the visually similar Chinese character `市`), matching the pinned upstream implementation.

These source-level corrections are committed, but the tests are still NOT RUN and no real model asset has been converted.

## Oracle safety and parity result semantics

The upstream Python oracle calls unrestricted `pickle.load()`. The runner now verifies the exact upstream `g2pM.py` Git blob SHA-1 and all four official pickle assets' byte sizes and Git blob SHA-1 values before importing the upstream module. A modified or substituted pickle is rejected before the oracle's deserializer is reached. The generated reference records the verified provenance.

The JavaScript parity verifier now rejects reference files without the pinned source and all four pinned asset hashes. Exact output agreement is reported as `MATCH_UNVERIFIED_WEIGHTS` with exit code 2 while the converted runtime still marks `weightsVerified=false`; it cannot be misreported as a full PASS.

Regression tests were added for Git blob hashing, pinned source/asset acceptance, and rejection of modified source or pickle files. Tests remain authored but NOT RUN in this environment.

## Upstream polyphone behavior correction

A source-to-runtime comparison found one additional semantic mismatch: upstream G2pM accepts the classifier's predicted pronunciation class directly for a polyphonic character; it does not post-filter that class against the character's CEDICT candidate list. The JavaScript runtime's extra candidate-membership rejection was removed, and a regression fixture now checks that the classifier output is preserved. This is required for exact upstream behavior rather than adding a new policy not present in the reference implementation.

## End-to-end oracle package handoff

The pinned DH-31 fetcher now also retrieves the exact official `g2pM.py` source (Git blob SHA-1 `30f71c4bcb62d9ffef80fb598cce942faea682d9`, 9,064 bytes) alongside the four pickle assets. The upstream repository tree at the pinned revision confirms all five files live under `g2pM/`.

The DH-36 oracle runner loads the already-verified source directly from the supplied package directory using an explicit file path, rather than relying on ambient Python module search paths. Thus the five-file fetch output directory can be passed directly to both the oracle runner and the converter (the converter consumes only the four pickle files).

Download and actual execution remain REQUIRES TEST; no model binaries have been added to the repository.

## Oracle verify-to-load race hardening

The official upstream oracle uses unrestricted `pickle.load()`. The runner previously verified files in the user-supplied package directory and then imported/reopened them from that same directory. That left a verify-then-reopen (TOCTOU) gap.

The runner now reads each pinned source/asset once, validates the exact bytes, copies those same bytes into a fresh private temporary directory, and imports `g2pM.py` only from that staged snapshot. The official source then resolves its pickle assets relative to the staged source file. The temporary directory is automatically removed after inference. A regression test replaces the original input files after staging and asserts the staged bytes remain unchanged.

This narrows the risk to the trusted, SHA-1-pinned upstream artifacts and the local runtime; it does not make unrestricted pickle safe for arbitrary files. Real official artifact download and inference remain REQUIRES TEST.
