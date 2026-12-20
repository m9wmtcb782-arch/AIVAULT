const KEYPOINT_NAMES = Object.freeze([
  'nose', 'left_eye', 'right_eye', 'left_ear', 'right_ear',
  'left_shoulder', 'right_shoulder', 'left_elbow', 'right_elbow',
  'left_wrist', 'right_wrist', 'left_hip', 'right_hip',
  'left_knee', 'right_knee', 'left_ankle', 'right_ankle',
]);

// COCO-17 / MoveNet connection topology; indices refer to KEYPOINT_NAMES.
const SKELETON_EDGES = Object.freeze([
  [0, 1], [0, 2], [1, 3], [2, 4],
  [0, 5], [0, 6], [5, 6],
  [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16],
]);

const SHA256 = /^[a-f0-9]{64}$/i;
const MODEL_REVISION = '1baf53634ad1a1b18749fd8ae205e6265c6077af';

export const MOVENET_SINGLEPOSE_LIGHTNING = Object.freeze({
  id: 'movenet-singlepose-lightning-onnx',
  version: MODEL_REVISION,
  repository: 'Xenova/movenet-singlepose-lightning',
  revision: MODEL_REVISION,
  artifactPath: 'onnx/model.onnx',
  artifactUrl: `https://huggingface.co/Xenova/movenet-singlepose-lightning/resolve/${MODEL_REVISION}/onnx/model.onnx`,
  artifactSha256: '1ad4f8d6c2f776a9967db3993c9ca740bc350104f9d37c151dc183fc29a464ad',
  artifactBytes: 9867100,
  license: 'Apache-2.0',
  task: 'single-person-2d-pose-estimation',
  keypointCount: 17,
  confidenceThreshold: 0.3,
  status: 'CANDIDATE_NOT_RUNTIME_VERIFIED',
});

function fail(message) { throw new TypeError(message); }

/**
 * Validate and normalize the flattened MoveNet [1,1,17,3] output.
 * The source model stores each point as [y, x, confidence].
 * This adapter validates data only; it does not execute a model.
 */
export function adaptMoveNetKeypoints(output, {
  outputDims = [1, 1, 17, 3],
  sourceWidth,
  sourceHeight,
  sourceImageSha256,
  modelArtifactSha256 = MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256,
  confidenceThreshold = MOVENET_SINGLEPOSE_LIGHTNING.confidenceThreshold,
} = {}) {
  if (!(output instanceof Float32Array)) fail('MoveNet 輸出必須是 Float32Array');
  if (!Array.isArray(outputDims) || outputDims.join(',') !== '1,1,17,3') {
    fail('MoveNet 輸出維度必須是 [1,1,17,3]');
  }
  if (output.length !== 17 * 3) fail('MoveNet 關鍵點輸出長度必須是 51');
  if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight) ||
      sourceWidth < 1 || sourceHeight < 1 || sourceWidth * sourceHeight > 40_000_000) {
    fail('來源影像尺寸不合法');
  }
  if (!SHA256.test(sourceImageSha256 ?? '')) fail('必須提供來源影像 SHA-256');
  if (!SHA256.test(modelArtifactSha256 ?? '') ||
      modelArtifactSha256.toLowerCase() !== MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256) {
    fail('MoveNet 模型 SHA-256 與已固定候選版本不符');
  }
  if (!Number.isFinite(confidenceThreshold) || confidenceThreshold < 0 || confidenceThreshold > 1) {
    fail('關鍵點信心門檻必須介於 0 至 1');
  }

  const keypoints = [];
  const lowConfidence = [];
  for (let index = 0; index < KEYPOINT_NAMES.length; index++) {
    const offset = index * 3;
    const y = output[offset];
    const x = output[offset + 1];
    const confidence = output[offset + 2];
    if (![x, y, confidence].every(Number.isFinite)) fail(`關鍵點 ${KEYPOINT_NAMES[index]} 含非有限數值`);
    if (x < 0 || x > 1 || y < 0 || y > 1) fail(`關鍵點 ${KEYPOINT_NAMES[index]} 座標超出正規化影像範圍`);
    if (confidence < 0 || confidence > 1) fail(`關鍵點 ${KEYPOINT_NAMES[index]} 信心值不在 0 至 1 範圍`);
    const visible = confidence >= confidenceThreshold;
    if (!visible) lowConfidence.push(KEYPOINT_NAMES[index]);
    keypoints.push(Object.freeze({
      id: index,
      name: KEYPOINT_NAMES[index],
      x,
      y,
      pixelX: x * sourceWidth,
      pixelY: y * sourceHeight,
      confidence,
      visible,
    }));
  }

  return Object.freeze({
    contractVersion: 'aivault-human-pose-v1',
    sourceWidth,
    sourceHeight,
    sourceImageSha256: sourceImageSha256.toLowerCase(),
    model: Object.freeze({
      id: MOVENET_SINGLEPOSE_LIGHTNING.id,
      version: MOVENET_SINGLEPOSE_LIGHTNING.version,
      artifactSha256: MOVENET_SINGLEPOSE_LIGHTNING.artifactSha256,
      license: MOVENET_SINGLEPOSE_LIGHTNING.license,
      status: MOVENET_SINGLEPOSE_LIGHTNING.status,
    }),
    coordinateSpace: 'normalized-image-xy',
    keypoints: Object.freeze(keypoints),
    edges: SKELETON_EDGES,
    confidenceThreshold,
    lowConfidence: Object.freeze(lowConfidence),
    detectedKeypointCount: keypoints.filter(point => point.visible).length,
    inferencePerformedByAdapter: false,
    validation: 'POSE_KEYPOINT_CONTRACT_VALIDATED',
  });
}

export const MOVENET_KEYPOINT_NAMES = KEYPOINT_NAMES;
export const HUMAN_SKELETON_EDGES = SKELETON_EDGES;
