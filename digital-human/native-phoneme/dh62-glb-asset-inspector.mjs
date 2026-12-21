/**
 * DH-62 — inspect a GLB v2 asset for actual mesh, morph-target, skin and animation data.
 * This is an asset audit only: it does not render, retarget, or infer facial quality.
 */
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const FACE_NAME = /face|mouth|jaw|lip|viseme|phoneme|blend.?shape|brow|eye|blink|cheek|tongue/i;

function fail(code, Type = TypeError) { throw new Type(code); }

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  fail("DH62_GLB_BYTES_REQUIRED");
}

export function inspectDH62GlbAsset(input) {
  const bytes = asBytes(input);
  if (bytes.byteLength < 20) fail("DH62_GLB_TOO_SHORT", RangeError);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== GLB_MAGIC) fail("DH62_GLB_MAGIC_INVALID");
  const version = view.getUint32(4, true);
  const declaredLength = view.getUint32(8, true);
  if (version !== 2) fail("DH62_GLB_VERSION_UNSUPPORTED", RangeError);
  if (declaredLength !== bytes.byteLength) fail("DH62_GLB_LENGTH_MISMATCH", RangeError);

  let offset = 12;
  let document = null;
  let jsonChunks = 0;
  while (offset + 8 <= declaredLength) {
    const length = view.getUint32(offset, true);
    const type = view.getUint32(offset + 4, true);
    offset += 8;
    if (length % 4 !== 0 || offset + length > declaredLength) fail("DH62_GLB_CHUNK_INVALID", RangeError);
    if (type === JSON_CHUNK) {
      jsonChunks += 1;
      if (jsonChunks > 1) fail("DH62_GLB_JSON_CHUNK_DUPLICATE");
      const text = new TextDecoder("utf-8", { fatal: true })
        .decode(bytes.subarray(offset, offset + length))
        .replace(/[\u0000\u0020]+$/g, "");
      try { document = JSON.parse(text); }
      catch { fail("DH62_GLB_JSON_INVALID", SyntaxError); }
    }
    offset += length;
  }
  if (offset !== declaredLength || !document || typeof document !== "object") {
    fail("DH62_GLB_JSON_CHUNK_REQUIRED");
  }

  const meshes = Array.isArray(document.meshes) ? document.meshes : [];
  const nodes = Array.isArray(document.nodes) ? document.nodes : [];
  const skins = Array.isArray(document.skins) ? document.skins : [];
  const animations = Array.isArray(document.animations) ? document.animations : [];
  const meshReports = meshes.map((mesh, meshIndex) => {
    const primitives = Array.isArray(mesh.primitives) ? mesh.primitives : [];
    const targetCount = primitives.reduce((sum, primitive) =>
      sum + (Array.isArray(primitive.targets) ? primitive.targets.length : 0), 0);
    const targetNames = Array.isArray(mesh.extras?.targetNames)
      ? mesh.extras.targetNames.filter(name => typeof name === "string")
      : [];
    return {
      meshIndex,
      name: typeof mesh.name === "string" ? mesh.name : null,
      primitiveCount: primitives.length,
      morphTargetCount: targetCount,
      targetNames,
      facialNameMatches: targetNames.filter(name => FACE_NAME.test(name))
    };
  });
  const allTargetNames = meshReports.flatMap(mesh => mesh.targetNames);
  const animationChannels = animations.reduce((sum, animation) =>
    sum + (Array.isArray(animation.channels) ? animation.channels.length : 0), 0);
  const weightAnimationChannels = animations.reduce((sum, animation) =>
    sum + (Array.isArray(animation.channels) ? animation.channels : [])
      .filter(channel => channel?.target?.path === "weights").length, 0);

  return {
    format: "glTF-Binary",
    version,
    byteLength: declaredLength,
    sceneCount: Array.isArray(document.scenes) ? document.scenes.length : 0,
    nodeCount: nodes.length,
    meshCount: meshes.length,
    meshes: meshReports,
    morphTargetCount: meshReports.reduce((sum, mesh) => sum + mesh.morphTargetCount, 0),
    morphTargetNames: allTargetNames,
    facialMorphNameMatches: [...new Set(meshReports.flatMap(mesh => mesh.facialNameMatches))],
    skinCount: skins.length,
    skinJointCounts: skins.map(skin => Array.isArray(skin.joints) ? skin.joints.length : 0),
    animationCount: animations.length,
    animationChannelCount: animationChannels,
    weightAnimationChannelCount: weightAnimationChannels,
    hasMorphTargets: meshReports.some(mesh => mesh.morphTargetCount > 0),
    hasNamedFacialMorphTargets: meshReports.some(mesh => mesh.facialNameMatches.length > 0),
    hasSkin: skins.length > 0,
    hasWeightAnimation: weightAnimationChannels > 0,
    limitations: [
      "Name matching is heuristic; it does not prove that a morph target deforms the intended facial region.",
      "This report does not validate mesh topology, skin deformation quality, renderer compatibility, or lip-sync timing.",
      "No asset bytes are uploaded or modified."
    ]
  };
}
