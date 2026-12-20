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

## CPU arithmetic compatibility refinement

The upstream checkpoint tensors are stored as float32, but the pinned Python implementation has mixed-precision behavior: embedding/input projection is float32; recurrent hidden/cell states are initialized with NumPy's default float64 zeros, so recurrent projection, gate combination, cell updates, and the later fully connected layers execute in float64. The JavaScript CPU runtime now mirrors this dtype transition and the source operation order (matrix product, bias addition, then input/recurrent affine addition).

The input projection uses scalar float32 accumulation; recurrent and FC projections use float64. NumPy/BLAS may use a different reduction order, so bit-identical parity is not assumed. Real official-weight parity must be measured against the pinned Python oracle.

## Pinned checkpoint dimensions — correction after real asset inspection

The four official files at revision `170526efad0a3ef9b55a9ad4579f73218f9be06c` were downloaded and matched their pinned Git blob SHA-1 values and byte sizes. Inspection of the actual `np_ckpt.pkl` reports:

- Embedding: `[5398, 64]`
- Forward/reverse LSTM input weights: `[128, 64]`
- Forward/reverse LSTM recurrent weights: `[128, 32]`
- LSTM biases: `[128]`
- First FC: `[32, 64]`, bias `[32]`
- Final FC: `[876, 32]`, bias `[876]`
- Hidden size: 32; pronunciation classes: 876; vocabulary entries: 5,398.
- Actual parameter count across the 13 tensors: 401,548.

This differs from the upstream README's published 477,228 parameter count and its implied dimensions. The converter and checkpoint audit now validate the hash-pinned checkpoint actually shipped at this revision (401,548), and explicitly report the README/checkpoint discrepancy rather than silently assuming the README figure. Whether the README figure describes another checkpoint/version remains NOT VERIFIED.

The actual Python/JavaScript numerical parity run has not yet completed. Structural validation is not accuracy validation.
