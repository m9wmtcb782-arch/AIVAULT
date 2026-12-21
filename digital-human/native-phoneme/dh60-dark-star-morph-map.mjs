import { AIVAULT_FACE_CHANNELS, AIVAULT_VISEMES } from "../animation-core.mjs";
import { applyAnimationSampleToMorphTargets } from "./dh59-morph-target-binding.mjs";

// Names are taken from the inspected AIVAULT-owned technical-dark-star-avatar.glb.
// One DH-18 channel may drive more than one morph target where the model separates
// upper/lower lip or left/right facial regions.
export const DARK_STAR_HEAD_MORPH_MAPPING = Object.freeze({
  face: Object.freeze({
    jawOpen: "h_expressions.MouthOpen_h",
    mouthClose: Object.freeze([
      "h_expressions.MPB_Up_h",
      "h_expressions.MPB_Down_h"
    ]),
    mouthFunnel: "h_expressions.Kiss_h",
    mouthPucker: "h_expressions.Kiss_h",
    mouthSmileLeft: "h_expressions.LsmileOpen_h",
    mouthSmileRight: "h_expressions.RsmileOpen_h",
    mouthFrownLeft: "h_expressions.LmouthSad_h",
    mouthFrownRight: "h_expressions.RmouthSad_h",
    eyeBlinkLeft: "h_expressions.LeyeClose_h",
    eyeBlinkRight: "h_expressions.ReyeClose_h",
    browDownLeft: "h_expressions.LbrowDown_h",
    browDownRight: "h_expressions.RbrowDown_h"
  }),
  viseme: Object.freeze({
    PP: Object.freeze([
      "h_expressions.MPB_Up_h",
      "h_expressions.MPB_Down_h"
    ]),
    FF: "h_expressions.FV_h",
    TH: "h_expressions.H_EST_h",
    DD: "h_expressions.TD_I_h",
    kk: "h_expressions.KG_h",
    CH: "h_expressions.SH_CH_h",
    SS: "h_expressions.S_h",
    aa: "h_expressions.AE_AA_h",
    E: "h_expressions.Ax_E_h",
    I: "h_expressions.TD_I_h",
    O: "h_expressions.AO_a_h",
    U: "h_expressions.UW_U_h"
  })
});

export const DARK_STAR_TEETH_MORPH_MAPPING = Object.freeze({
  face: Object.freeze({}),
  viseme: Object.freeze({
    PP: "t_MPB_h",
    FF: "t_FV_h",
    TH: "t_H_EST_h",
    DD: "t_TD_I_h",
    kk: "t_KG_h",
    CH: "t_SH_CH_h",
    SS: "t_S_h",
    aa: "t_AE_AA_h",
    E: "t_Ax_E_h",
    I: "t_TD_I_h",
    O: "t_AO_a_h",
    U: "t_UW_U_h"
  })
});

function entries(mapping) {
  return Object.entries(mapping).flatMap(([kind, channels]) =>
    Object.entries(channels).flatMap(([channel, targets]) =>
      (Array.isArray(targets) ? targets : [targets])
        .map(targetName => ({ kind, channel, targetName }))));
}

function inspectMesh(mesh, mapping, label) {
  if (!mesh || !mesh.morphTargetDictionary ||
      !Array.isArray(mesh.morphTargetInfluences)) {
    throw new TypeError("DARK_STAR_" + label + "_MORPH_MESH_REQUIRED");
  }
  const missing = entries(mapping).filter(({ targetName }) => {
    const index = mesh.morphTargetDictionary[targetName];
    return !Number.isInteger(index) || index < 0 ||
      index >= mesh.morphTargetInfluences.length;
  });
  return Object.freeze({
    mesh: label,
    mappedTargetCount: entries(mapping).length,
    missingTargets: Object.freeze(missing)
  });
}

export function validateDarkStarMorphTargets(headMesh, teethMesh) {
  const head = inspectMesh(headMesh, DARK_STAR_HEAD_MORPH_MAPPING, "HEAD");
  const teeth = inspectMesh(teethMesh, DARK_STAR_TEETH_MORPH_MAPPING, "TEETH");
  const unsupportedFaceChannels = AIVAULT_FACE_CHANNELS.filter(
    channel => !(channel in DARK_STAR_HEAD_MORPH_MAPPING.face));
  const unsupportedVisemes = AIVAULT_VISEMES.filter(
    channel => !(channel in DARK_STAR_HEAD_MORPH_MAPPING.viseme));
  const missingTargetCount = head.missingTargets.length + teeth.missingTargets.length;
  return Object.freeze({
    valid: missingTargetCount === 0,
    status: missingTargetCount === 0
      ? "DARK_STAR_MORPH_MAPPING_VALID"
      : "DARK_STAR_MORPH_MAPPING_MISSING_TARGETS",
    head,
    teeth,
    unsupportedFaceChannels: Object.freeze(unsupportedFaceChannels),
    unsupportedVisemes: Object.freeze(unsupportedVisemes)
  });
}

export function applyDarkStarAnimationSample(headMesh, teethMesh, sample) {
  const validation = validateDarkStarMorphTargets(headMesh, teethMesh);
  if (!validation.valid) {
    throw new TypeError("DARK_STAR_MORPH_TARGETS_MISSING:" +
      [...validation.head.missingTargets, ...validation.teeth.missingTargets]
        .map(item => item.targetName).join(","));
  }
  // Apply face and viseme layers in one pass so shared targets (e.g. lip
  // closure used by both mouthClose and PP) are combined by max weight,
  // rather than the second pass resetting the first layer.
  const head = applyAnimationSampleToMorphTargets(
    headMesh, sample, {
      face: DARK_STAR_HEAD_MORPH_MAPPING.face,
      viseme: DARK_STAR_HEAD_MORPH_MAPPING.viseme
    });
  const teeth = applyAnimationSampleToMorphTargets(
    teethMesh, sample, DARK_STAR_TEETH_MORPH_MAPPING);
  return Object.freeze({
    model: "AIVAULT_TECHNICAL_DARK_STAR_AVATAR",
    head,
    teeth,
    unsupportedFaceChannels: validation.unsupportedFaceChannels,
    unsupportedVisemes: validation.unsupportedVisemes,
    rendererMutation: true,
    geometryMutation: false,
    uploaded: false
  });
}
