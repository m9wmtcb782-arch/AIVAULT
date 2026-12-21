/**
 * DH-60 — Configurable viseme-channel to morph-target adapter.
 *
 * Bridges DH-59 channel weights to a host-provided morph-target mesh interface.
 * It deliberately requires an explicit rig mapping; it does not invent or
 * claim a universal Mandarin viseme-to-face-shape mapping.
 */
export const DH60_SCHEMA = "aivault.dh60.viseme-morph-target-adapter.v1";
const fail = code => { const e = new TypeError(code); e.code = code; throw e; };
const finite = Number.isFinite;
const clamp01 = n => Math.max(0, Math.min(1, n));

/**
 * meshes: [{ morphTargetDictionary: { name: index }, morphTargetInfluences: number[] }]
 * mapping: { "PP": [{ meshIndex: 0, targetName: "mouthClose", gain: 1 }] }
 *
 * Multiple viseme channels may contribute to a target; contributions are
 * summed then clamped. The caller owns phonetic calibration and rig semantics.
 */
export function createDH60MorphTargetAdapter(meshes, mapping, options = {}) {
  if (!Array.isArray(meshes) || !meshes.length ||
      !Array.isArray(mapping) && (!mapping || typeof mapping !== "object")) {
    fail("DH60_RIG_INPUT_INVALID");
  }
  if (options.resetUnmapped !== undefined && typeof options.resetUnmapped !== "boolean") {
    fail("DH60_OPTIONS_INVALID");
  }
  const targetPlan = new Map();
  const channelPlan = new Map();

  for (const [channel, entries] of Object.entries(mapping)) {
    if (!channel.trim() || !Array.isArray(entries) || !entries.length) {
      fail("DH60_CHANNEL_MAPPING_INVALID");
    }
    const normalized = [];
    for (const entry of entries) {
      const mesh = meshes[entry.meshIndex];
      if (!Number.isInteger(entry.meshIndex) || !mesh ||
          !mesh.morphTargetDictionary || !Array.isArray(mesh.morphTargetInfluences) ||
          typeof entry.targetName !== "string" || !entry.targetName.trim() ||
          !finite(entry.gain) || entry.gain < 0 || entry.gain > 2) {
        fail("DH60_TARGET_MAPPING_INVALID");
      }
      const index = mesh.morphTargetDictionary[entry.targetName];
      if (!Number.isInteger(index) || index < 0 || index >= mesh.morphTargetInfluences.length) {
        fail("DH60_MORPH_TARGET_NOT_FOUND");
      }
      const key = entry.meshIndex + ":" + index;
      const plan = targetPlan.get(key) ?? { meshIndex: entry.meshIndex, index, channels: [] };
      plan.channels.push({ channel, gain: entry.gain });
      targetPlan.set(key, plan);
      normalized.push({ meshIndex: entry.meshIndex, index, gain: entry.gain });
    }
    channelPlan.set(channel, normalized);
  }

  const managed = [...targetPlan.values()];
  let disposed = false;
  let frameCount = 0;

  function assertLive() {
    if (disposed) fail("DH60_ADAPTER_DISPOSED");
    for (const plan of managed) {
      const mesh = meshes[plan.meshIndex];
      if (!Array.isArray(mesh.morphTargetInfluences) ||
          plan.index >= mesh.morphTargetInfluences.length) fail("DH60_RIG_CHANGED");
    }
  }

  function applyVisemeChannels(channels, metadata = {}) {
    assertLive();
    if (!channels || typeof channels !== "object" || Array.isArray(channels)) {
      fail("DH60_CHANNEL_VALUES_INVALID");
    }
    const values = new Map();
    for (const [channel, value] of Object.entries(channels)) {
      if (!finite(value)) fail("DH60_CHANNEL_VALUE_INVALID");
      values.set(channel, clamp01(value));
    }
    for (const plan of managed) {
      let value = 0;
      for (const contribution of plan.channels) {
        value += (values.get(contribution.channel) ?? 0) * contribution.gain;
      }
      meshes[plan.meshIndex].morphTargetInfluences[plan.index] = clamp01(value);
    }
    frameCount++;
    return Object.freeze({
      schema: DH60_SCHEMA,
      frameCount,
      managedTargetCount: managed.length,
      sourceAudioSha256: metadata.sourceAudioSha256 ?? null,
      reviewBatchId: metadata.reviewBatchId ?? null
    });
  }

  function reset() {
    assertLive();
    for (const plan of managed) meshes[plan.meshIndex].morphTargetInfluences[plan.index] = 0;
    return Object.freeze({ schema: DH60_SCHEMA, reset: true, managedTargetCount: managed.length });
  }

  function dispose() {
    if (disposed) return Object.freeze({ schema: DH60_SCHEMA, state: "DISPOSED" });
    for (const plan of managed) {
      const mesh = meshes[plan.meshIndex];
      if (Array.isArray(mesh.morphTargetInfluences) && plan.index < mesh.morphTargetInfluences.length) {
        mesh.morphTargetInfluences[plan.index] = 0;
      }
    }
    disposed = true;
    return Object.freeze({ schema: DH60_SCHEMA, state: "DISPOSED" });
  }

  return Object.freeze({
    schema: DH60_SCHEMA,
    applyVisemeChannels,
    reset,
    dispose,
    getFrameCount: () => frameCount,
    getManagedTargetCount: () => managed.length,
    getMappedChannels: () => Object.freeze([...channelPlan.keys()])
  });
}
