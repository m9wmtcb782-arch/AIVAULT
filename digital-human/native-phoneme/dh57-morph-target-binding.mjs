/**
 * DH-57 — runtime morph-target binding adapter.
 * Applies DH-56 named control frames to Three.js-compatible morph target meshes.
 * No Three.js dependency: meshes are supplied by the host renderer.
 */
const finite = Number.isFinite;
const MAX_TARGETS = 64;
const MAX_BINDINGS_PER_TARGET = 128;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function fail(code, Type = TypeError) { throw new Type(code); }

function validateTarget(target, index) {
  if (!target || typeof target.id !== "string" || !target.id.trim() ||
      !target.mesh || !target.mesh.morphTargetDictionary ||
      !Array.isArray(target.mesh.morphTargetInfluences) ||
      !target.controls || typeof target.controls !== "object" ||
      Array.isArray(target.controls)) fail("DH57_TARGET_INVALID");
  const names = Object.keys(target.controls);
  if (!names.length || names.length > MAX_BINDINGS_PER_TARGET) fail("DH57_BINDINGS_INVALID", RangeError);
  const resolved = [];
  for (const [controlName, specValue] of Object.entries(target.controls)) {
    const spec = typeof specValue === "string" ? { morphTarget: specValue } : specValue;
    if (!spec || typeof spec.morphTarget !== "string" || !spec.morphTarget.trim()) fail("DH57_MORPH_NAME_INVALID");
    const morphIndex = target.mesh.morphTargetDictionary[spec.morphTarget];
    if (!Number.isInteger(morphIndex) || morphIndex < 0 ||
        morphIndex >= target.mesh.morphTargetInfluences.length) fail("DH57_MORPH_TARGET_NOT_FOUND");
    const inputMin = spec.inputMin ?? 0;
    const inputMax = spec.inputMax ?? 1;
    const outputMin = spec.outputMin ?? 0;
    const outputMax = spec.outputMax ?? 1;
    if (![inputMin,inputMax,outputMin,outputMax].every(finite) ||
        inputMin >= inputMax || outputMin > outputMax) fail("DH57_BINDING_RANGE_INVALID", RangeError);
    const current = target.mesh.morphTargetInfluences[morphIndex];
    if (!finite(current)) fail("DH57_MORPH_INFLUENCE_INVALID", RangeError);
    resolved.push({ controlName, morphTarget: spec.morphTarget, morphIndex,
      inputMin,inputMax,outputMin,outputMax, baseline: current });
  }
  return { id: target.id, mesh: target.mesh, resolved, index };
}

export function createDH57MorphTargetBinding({ targets, strict = true } = {}) {
  if (!Array.isArray(targets) || !targets.length || targets.length > MAX_TARGETS) {
    fail("DH57_TARGETS_REQUIRED", RangeError);
  }
  if (typeof strict !== "boolean") fail("DH57_STRICT_FLAG_INVALID");
  const ids = new Set();
  const resolvedTargets = targets.map(validateTarget);
  for (const target of resolvedTargets) {
    if (ids.has(target.id)) fail("DH57_TARGET_ID_DUPLICATE");
    ids.add(target.id);
    const morphs = new Set();
    for (const binding of target.resolved) {
      if (morphs.has(binding.morphIndex)) fail("DH57_MORPH_BINDING_DUPLICATE");
      morphs.add(binding.morphIndex);
    }
  }

  let disposed = false;
  let appliedFrames = 0;
  function assertLive() { if (disposed) fail("DH57_BINDING_DISPOSED"); }

  function apply(frame) {
    assertLive();
    if (!frame || !frame.controls || typeof frame.controls !== "object" ||
        Array.isArray(frame.controls)) fail("DH57_FRAME_INVALID");
    const writes = [];
    const unresolved = [];
    for (const target of resolvedTargets) {
      for (const binding of target.resolved) {
        const value = frame.controls[binding.controlName];
        if (!finite(value)) {
          unresolved.push({ targetId: target.id, control: binding.controlName });
          if (strict) fail("DH57_CONTROL_VALUE_MISSING");
          continue;
        }
        const ratio = clamp((value - binding.inputMin) / (binding.inputMax - binding.inputMin), 0, 1);
        const mapped = binding.outputMin + ratio * (binding.outputMax - binding.outputMin);
        writes.push({ target, binding, value: clamp(mapped, 0, 1) });
      }
    }
    // All strict-mode validation completes before the first mesh mutation.
    for (const write of writes) {
      write.target.mesh.morphTargetInfluences[write.binding.morphIndex] = write.value;
    }
    appliedFrames += 1;
    return {
      applied: true,
      frameIndex: Number.isInteger(frame.frameIndex) ? frame.frameIndex : null,
      appliedTargets: new Set(writes.map(x => x.target.id)).size,
      appliedMorphs: writes.length,
      unresolved,
      rendererInvoked: false
    };
  }

  function restore() {
    assertLive();
    for (const target of resolvedTargets) {
      for (const binding of target.resolved) {
        target.mesh.morphTargetInfluences[binding.morphIndex] = binding.baseline;
      }
    }
    return { restored: true, restoredMorphs: resolvedTargets.reduce((n,t)=>n+t.resolved.length,0) };
  }

  function dispose({ restoreBaseline = true } = {}) {
    if (disposed) return { disposed: true, alreadyDisposed: true };
    if (restoreBaseline) restore();
    disposed = true;
    return { disposed: true, restoredBaseline: restoreBaseline };
  }

  return {
    apply,
    restore,
    dispose,
    getStatus: () => ({ disposed, appliedFrames, targetCount: resolvedTargets.length,
      morphBindingCount: resolvedTargets.reduce((n,t)=>n+t.resolved.length,0) })
  };
}
