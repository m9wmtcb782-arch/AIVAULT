import { AIVAULT_FACE_CHANNELS, AIVAULT_VISEMES } from "../animation-core.mjs";

function assert(condition, code) {
  if (!condition) throw new TypeError(code);
}
function validateMap(entries, allowed, kind) {
  assert(entries && typeof entries === "object" && !Array.isArray(entries),
    kind + "_MAPPING_INVALID");
  for (const [channel, target] of Object.entries(entries)) {
    assert(allowed.includes(channel), kind + "_CHANNEL_INVALID:" + channel);
    const targets = Array.isArray(target) ? target : [target];
    assert(targets.length > 0 && targets.every(name =>
      typeof name === "string" && name.trim()),
      kind + "_TARGET_NAME_INVALID:" + channel);
  }
}
function collectBindings(mesh, mapping, missingTargetPolicy) {
  assert(mesh && mesh.morphTargetDictionary &&
    typeof mesh.morphTargetDictionary === "object" &&
    Array.isArray(mesh.morphTargetInfluences), "MORPH_TARGET_MESH_REQUIRED");
  assert(missingTargetPolicy === "error" || missingTargetPolicy === "skip",
    "MISSING_TARGET_POLICY_INVALID");
  validateMap(mapping?.face ?? {}, AIVAULT_FACE_CHANNELS, "FACE");
  validateMap(mapping?.viseme ?? {}, AIVAULT_VISEMES, "VISEME");
  const bindings = [];
  const missingTargets = [];
  for (const [kind, entries] of [["face", mapping?.face ?? {}],
    ["viseme", mapping?.viseme ?? {}]]) {
    for (const [channel, target] of Object.entries(entries)) {
      const targetNames = Array.isArray(target) ? target : [target];
      for (const targetName of targetNames) {
        const index = mesh.morphTargetDictionary[targetName];
        if (!Number.isInteger(index) || index < 0 ||
          index >= mesh.morphTargetInfluences.length) {
          missingTargets.push({ kind, channel, targetName });
          continue;
        }
        bindings.push({ kind, channel, targetName, index });
      }
    }
  }
  if (missingTargetPolicy === "error" && missingTargets.length) {
    throw new TypeError("MORPH_TARGET_NOT_FOUND:" +
      missingTargets.map(x => x.targetName).join(","));
  }
  return { bindings, missingTargets };
}

/**
 * Writes DH-18 sampled face/viseme weights to an existing Three.js-style
 * morph-target mesh. Target names must be explicitly inspected and supplied.
 */
export function applyAnimationSampleToMorphTargets(mesh, sample, mapping, {
  missingTargetPolicy = "error"
} = {}) {
  assert(sample?.version === "aivault-human-animation-sample-v1",
    "DH18_ANIMATION_SAMPLE_REQUIRED");
  assert(sample.faceWeights && sample.visemeWeights,
    "DH18_SAMPLE_CHANNELS_REQUIRED");
  const { bindings, missingTargets } =
    collectBindings(mesh, mapping, missingTargetPolicy);
  const next = new Map();
  for (const binding of bindings) {
    const weights = binding.kind === "face" ? sample.faceWeights : sample.visemeWeights;
    const weight = weights[binding.channel];
    assert(Number.isFinite(weight) && weight >= 0 && weight <= 1,
      "ANIMATION_WEIGHT_INVALID:" + binding.channel);
    next.set(binding.index, Math.max(next.get(binding.index) ?? 0, weight));
  }
  for (const binding of bindings) mesh.morphTargetInfluences[binding.index] = 0;
  for (const [index, weight] of next)
    mesh.morphTargetInfluences[index] = weight;
  return Object.freeze({
    appliedTargetCount: next.size,
    appliedChannelCount: bindings.length,
    missingTargets: Object.freeze(missingTargets),
    updatedIndices: Object.freeze([...next.keys()]),
    rendererMutation: true,
    geometryMutation: false,
    uploaded: false
  });
}

export function resetAnimationMorphTargets(mesh, mapping, {
  missingTargetPolicy = "skip"
} = {}) {
  const { bindings, missingTargets } =
    collectBindings(mesh, mapping, missingTargetPolicy);
  const indices = [...new Set(bindings.map(binding => binding.index))];
  for (const index of indices) mesh.morphTargetInfluences[index] = 0;
  return Object.freeze({
    resetTargetCount: indices.length,
    missingTargets: Object.freeze(missingTargets),
    uploaded: false
  });
}
