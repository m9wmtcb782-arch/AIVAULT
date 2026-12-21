/**
 * DH-63 — Dark Star GLB rig profile.
 * Builds DH-60/DH-61 control and DH-57 binding configuration from a host-loaded
 * GLTF mesh's actual morphTargetDictionary. Viseme weights remain caller-authored.
 */
import { createDH61LiveFacePipeline } from "./dh61-live-face-pipeline.mjs";

const finite = Number.isFinite;
const MAX_CONTROLS = 128;
function fail(code, Type = TypeError) { throw new Type(code); }

export function createDH63DarkStarRigProfile({ mesh, meshId = "dark-star-face", visemeControls } = {}) {
  if (!mesh || !mesh.morphTargetDictionary ||
      typeof mesh.morphTargetDictionary !== "object" ||
      Array.isArray(mesh.morphTargetDictionary) ||
      !Array.isArray(mesh.morphTargetInfluences)) fail("DH63_MESH_INVALID");
  if (typeof meshId !== "string" || !meshId.trim()) fail("DH63_MESH_ID_INVALID");
  if (!visemeControls || typeof visemeControls !== "object" || Array.isArray(visemeControls) ||
      !Object.keys(visemeControls).length) fail("DH63_VISEME_CONTROLS_REQUIRED");

  const entries = Object.entries(mesh.morphTargetDictionary);
  if (!entries.length || entries.length > MAX_CONTROLS) fail("DH63_MORPH_TARGET_COUNT_INVALID", RangeError);
  const usedIndices = new Set();
  const names = [];
  for (const [name, index] of entries) {
    if (!name.trim() || !Number.isInteger(index) || index < 0 ||
        index >= mesh.morphTargetInfluences.length || usedIndices.has(index) ||
        !finite(mesh.morphTargetInfluences[index])) fail("DH63_MORPH_TARGET_INVALID");
    usedIndices.add(index);
    names.push(name);
  }

  const known = new Set(names);
  const normalizedVisemes = {};
  for (const [viseme, weights] of Object.entries(visemeControls)) {
    if (!viseme.trim() || !weights || typeof weights !== "object" || Array.isArray(weights)) {
      fail("DH63_VISEME_MAPPING_INVALID");
    }
    const normalized = {};
    for (const [name, value] of Object.entries(weights)) {
      if (!known.has(name)) fail("DH63_VISEME_TARGET_NOT_FOUND");
      if (!finite(value) || value < 0 || value > 1) fail("DH63_VISEME_WEIGHT_INVALID", RangeError);
      normalized[name] = value;
    }
    if (!Object.keys(normalized).length) fail("DH63_VISEME_MAPPING_EMPTY");
    normalizedVisemes[viseme] = normalized;
  }

  const rig = {
    id: "aivault-dark-star-glb-v1",
    controls: names.map(name => ({ name, min: 0, max: 1, neutral: 0 }))
  };
  const targets = [{
    id: meshId,
    mesh,
    controls: Object.fromEntries(names.map(name => [name, {
      morphTarget: name, inputMin: 0, inputMax: 1, outputMin: 0, outputMax: 1
    }]))
  }];

  return {
    rig,
    visemeControls: normalizedVisemes,
    targets,
    getAvailableMorphTargets: () => [...names],
    profile: {
      id: rig.id,
      meshId,
      controlCount: names.length,
      mappedVisemes: Object.keys(normalizedVisemes),
      source: "HOST_LOADED_GLTF_MORPH_TARGET_DICTIONARY",
      mappingAuthorship: "CALLER_SUPPLIED",
      rendererInvoked: false
    }
  };
}

/**
 * Connect a host-loaded Dark Star face mesh to the DH-61 live pipeline.
 * Caller must provide real audio clock, DH-55 phone timeline and reviewed
 * viseme controls; this helper never fabricates phoneme-to-mouth weights.
 */
export function createDH63DarkStarLiveFacePipeline(input = {}) {
  const {
    mesh, meshId, visemeControls, ...pipelineOptions
  } = input;
  const profile = createDH63DarkStarRigProfile({ mesh, meshId, visemeControls });
  const pipeline = createDH61LiveFacePipeline({
    ...pipelineOptions,
    rig: profile.rig,
    visemeControls: profile.visemeControls,
    targets: profile.targets
  });
  return {
    ...pipeline,
    getRigProfile: () => profile.profile,
    getAvailableMorphTargets: profile.getAvailableMorphTargets
  };
}
