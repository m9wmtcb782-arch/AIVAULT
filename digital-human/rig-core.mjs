import { MOVENET_KEYPOINT_NAMES, HUMAN_SKELETON_EDGES } from './pose-contract.mjs';

const PARENTS = Object.freeze({
  nose: null, left_eye: 'nose', right_eye: 'nose',
  left_ear: 'left_eye', right_ear: 'right_eye',
  left_shoulder: null, right_shoulder: null,
  left_elbow: 'left_shoulder', right_elbow: 'right_shoulder',
  left_wrist: 'left_elbow', right_wrist: 'right_elbow',
  left_hip: null, right_hip: null,
  left_knee: 'left_hip', right_knee: 'right_hip',
  left_ankle: 'left_knee', right_ankle: 'right_knee',
});
const MIN_SCALE = 1e-5;

function fail(message) { throw new TypeError(message); }
function finitePoint(point) {
  return point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
    Number.isFinite(point.confidence) && point.confidence >= 0 && point.confidence <= 1;
}

/**
 * Convert validated 2D keypoints into a normalized 2.5D rig descriptor.
 * X/Y are image-derived; Z is deliberately null because a single 2D pose
 * cannot reveal metric depth. This is a rigging scaffold, not 3D reconstruction.
 */
export function buildHumanRigFromPose(pose, {
  minimumConfidence = 0.3,
  fallbackScale = null,
} = {}) {
  if (pose?.contractVersion !== 'aivault-human-pose-v1' ||
      pose?.coordinateSpace !== 'normalized-image-xy' ||
      !Array.isArray(pose.keypoints) || pose.keypoints.length !== 17) {
    fail('輸入必須是有效的 AIVAULT 17 關節姿態契約');
  }
  if (!Number.isFinite(minimumConfidence) || minimumConfidence < 0 || minimumConfidence > 1) {
    fail('minimumConfidence 必須介於 0 至 1');
  }
  const byName = new Map(pose.keypoints.map(point => [point.name, point]));
  for (const name of MOVENET_KEYPOINT_NAMES) {
    const point = byName.get(name);
    if (!finitePoint(point) || point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) {
      fail(`關節資料不合法：${name}`);
    }
  }

  const leftShoulder = byName.get('left_shoulder');
  const rightShoulder = byName.get('right_shoulder');
  const leftHip = byName.get('left_hip');
  const rightHip = byName.get('right_hip');
  const shoulderWidth = Math.hypot(leftShoulder.x - rightShoulder.x, leftShoulder.y - rightShoulder.y);
  const hipWidth = Math.hypot(leftHip.x - rightHip.x, leftHip.y - rightHip.y);
  const scale = shoulderWidth > MIN_SCALE ? shoulderWidth :
    hipWidth > MIN_SCALE ? hipWidth : fallbackScale;
  if (!Number.isFinite(scale) || scale <= MIN_SCALE) {
    fail('肩寬與髖寬均不可用，無法建立可靠的正規化骨架尺度');
  }

  const root = {
    x: (leftHip.x + rightHip.x) / 2,
    y: (leftHip.y + rightHip.y) / 2,
  };
  const joints = MOVENET_KEYPOINT_NAMES.map((name, index) => {
    const point = byName.get(name);
    const parentName = PARENTS[name];
    const parent = parentName ? byName.get(parentName) : root;
    const visible = point.confidence >= minimumConfidence && parent.confidence !== undefined
      ? parent.confidence >= minimumConfidence
      : point.confidence >= minimumConfidence;
    const dx = point.x - parent.x;
    const dy = parent.y - point.y;
    const length = Math.hypot(dx, dy) / scale;
    return Object.freeze({
      id: index,
      name,
      parent: parentName ?? 'root',
      position: Object.freeze({
        x: (point.x - root.x) / scale,
        y: (root.y - point.y) / scale,
        z: null,
      }),
      confidence: point.confidence,
      visible,
      local: Object.freeze({
        length: parentName ? length : null,
        angleRad: parentName ? Math.atan2(dy, dx) : null,
        direction2D: parentName ? Object.freeze({
          x: length > MIN_SCALE ? dx / Math.hypot(dx, dy) : 0,
          y: length > MIN_SCALE ? dy / Math.hypot(dx, dy) : 0,
        }) : null,
      }),
    });
  });

  const bones = HUMAN_SKELETON_EDGES.map(([from, to]) => {
    const a = byName.get(MOVENET_KEYPOINT_NAMES[from]);
    const b = byName.get(MOVENET_KEYPOINT_NAMES[to]);
    const valid = a.confidence >= minimumConfidence && b.confidence >= minimumConfidence;
    return Object.freeze({
      id: `${MOVENET_KEYPOINT_NAMES[from]}__${MOVENET_KEYPOINT_NAMES[to]}`,
      from: MOVENET_KEYPOINT_NAMES[from],
      to: MOVENET_KEYPOINT_NAMES[to],
      length: Math.hypot(b.x - a.x, b.y - a.y) / scale,
      confidence: Math.min(a.confidence, b.confidence),
      valid,
      depth: 'UNOBSERVED',
    });
  });

  return Object.freeze({
    rigVersion: 'aivault-human-rig-2.5d-v1',
    sourcePoseContract: pose.contractVersion,
    sourceImageSha256: pose.sourceImageSha256,
    coordinateSpace: 'shoulder-width-normalized-2.5d',
    root: Object.freeze({ x: 0, y: 0, z: null, reference: 'midpoint-of-hips' }),
    scaleReference: shoulderWidth > MIN_SCALE ? 'shoulder-width' : 'hip-width',
    scaleInSourceImage: scale,
    depthStatus: 'UNOBSERVED_SINGLE_VIEW',
    joints: Object.freeze(joints),
    bones: Object.freeze(bones),
    constraints: Object.freeze({
      jointAngleLimits: 'NOT_CALIBRATED',
      metricBoneLengths: 'UNKNOWN',
      depthAndOcclusion: 'REQUIRES_MULTI_VIEW_OR_DEPTH_SENSOR',
    }),
    validation: 'RIG_DESCRIPTOR_BUILT_2D_ONLY',
  });
}

export function validateHumanRig(rig) {
  if (rig?.rigVersion !== 'aivault-human-rig-2.5d-v1' ||
      rig?.joints?.length !== 17 || rig?.bones?.length !== HUMAN_SKELETON_EDGES.length ||
      rig.depthStatus !== 'UNOBSERVED_SINGLE_VIEW') {
    fail('Rig descriptor 結構或深度聲明不合法');
  }
  for (const joint of rig.joints) {
    if (!joint.position || !Number.isFinite(joint.position.x) ||
        !Number.isFinite(joint.position.y) || joint.position.z !== null) {
      fail(`Rig 關節座標不合法：${joint?.name ?? 'unknown'}`);
    }
  }
  for (const bone of rig.bones) {
    if (!Number.isFinite(bone.length) || bone.length < 0 || bone.depth !== 'UNOBSERVED') {
      fail(`Rig 骨骼資料不合法：${bone?.id ?? 'unknown'}`);
    }
  }
  return Object.freeze({ valid: true, jointCount: 17, boneCount: rig.bones.length });
}
