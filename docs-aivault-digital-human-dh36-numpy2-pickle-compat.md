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

The upstream checkpoint tensors are converted to little-endian float32. The JavaScript CPU runtime now rounds intermediate affine products/sums, bias additions, sigmoid/tanh outputs, and cell-state operations to float32 instead of retaining Float64 intermediates. It also follows the source order: matrix product, bias addition, then input/recurrent affine addition. A cancellation-sensitive regression fixture guards dot-before-bias behavior.

This is a scalar float32 emulation, not a claim of bit-identical NumPy/BLAS accumulation. BLAS reduction order can differ; real official-weight parity remains NOT VERIFIED and must be measured against the pinned Python oracle.
