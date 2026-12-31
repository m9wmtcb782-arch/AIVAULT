/**
 * AIVAULT Digital Human Rig Inspector.
 * Inspects an already parsed glTF/GLB scene. It never loads files or mutates the model.
 * Metadata coverage is not a visual-quality or photorealism assessment.
 */
const FACE_GROUPS = Object.freeze({
  mouth: /mouth|lip|jaw|viseme|smile|frown|pucker|funnel|chew|blow|shout|chin/i,
  eyes: /eye|blink|squint|lid/i,
  brows: /brow/i,
  nose: /nose|nostril/i,
  cheeks: /cheek/i,
  neck: /neck/i,
});

export function inspectDigitalHumanRig(gltf) {
  if (!gltf || !gltf.scene || typeof gltf.scene.traverse !== "function") {
    throw new TypeError("DIGITAL_HUMAN_GLTF_SCENE_REQUIRED");
  }
  const meshes = [];
  const bones = new Set();
  let skinnedMeshCount = 0;
  gltf.scene.traverse((object) => {
    if (!object || typeof object !== "object") return;
    if (object.isBone === true || object.type === "Bone") {
      if (typeof object.name === "string" && object.name.trim()) bones.add(object.name);
    }
    if (object.isSkinnedMesh === true) {
      skinnedMeshCount += 1;
      for (const bone of object.skeleton?.bones ?? []) {
        if (typeof bone?.name === "string" && bone.name.trim()) bones.add(bone.name);
      }
    }
    if (object.isMesh === true) {
      const dictionary = object.morphTargetDictionary;
      const names = dictionary && typeof dictionary === "object" ? Object.keys(dictionary) : [];
      if (names.length) meshes.push({
        meshName: typeof object.name === "string" ? object.name : "(unnamed mesh)",
        morphTargetCount: names.length,
        morphTargetNames: names,
      });
    }
  });

  const allTargets = meshes.flatMap((mesh) => mesh.morphTargetNames);
  const coverage = Object.fromEntries(Object.entries(FACE_GROUPS).map(([group, pattern]) => [
    group, allTargets.filter((name) => pattern.test(name)).length,
  ]));
  const missingFaceGroups = ["mouth", "eyes", "brows"].filter((group) => coverage[group] === 0);
  const animations = Array.isArray(gltf.animations) ? gltf.animations.map((clip) => ({
    name: typeof clip?.name === "string" ? clip.name : "(unnamed clip)",
    duration: Number.isFinite(clip?.duration) ? clip.duration : null,
  })) : [];

  return {
    schemaVersion: "1.0.0",
    meshCount: meshes.length,
    morphTargetCount: allTargets.length,
    morphMeshes: meshes,
    faceCoverage: coverage,
    missingCoreFaceGroups: missingFaceGroups,
    boneCount: bones.size,
    boneNames: [...bones],
    skinnedMeshCount,
    animationClipCount: animations.length,
    animations,
    readiness: {
      faceRigCandidate: missingFaceGroups.length === 0,
      bodyRigCandidate: bones.size > 0 && skinnedMeshCount > 0,
      visualFidelity: "NOT_ASSESSABLE_FROM_RIG_METADATA",
      productionReady: false,
    },
    limitations: [
      "Inspects only an already parsed glTF scene; it does not load or upload a GLB/VRM file.",
      "Name-based face coverage is a screening signal, not proof that each morph target deforms the intended anatomy.",
      "Bone presence does not prove correct skeleton hierarchy, retargeting, balance, collision handling or natural motion.",
      "Photorealism, identity quality, texture quality and animation quality require visual review and runtime testing.",
    ],
  };
}
