import { validateSegmentationResult } from './segmentation-contract.mjs';

export const MEDIAPIPE_MULTICLASS_MODEL = Object.freeze({
  id: 'google-mediapipe-selfie-multiclass-256x256-onnx',
  version: '1',
  repository: 'senty-au/selfie_multiclass_256x256-ONNX',
  license: 'Apache-2.0',
  inputName: 'input_29',
  inputShape: Object.freeze([1, 256, 256, 3]),
  outputShape: Object.freeze([1, 256, 256, 6]),
  artifactSha256: '35ec1ecd9ee7f85073c99c00020b7f6751b69506eeacf683bc8665f6117f85b0',
  classNames: Object.freeze(['background', 'hair', 'body_skin', 'face_skin', 'clothes', 'others']),
});
const MODEL_TO_AIVAULT_LABEL = Object.freeze([0, 2, 1, 1, 8, 6]);
const SHA256 = /^[a-f0-9]{64}$/i;
function fail(message) { throw new TypeError(message); }

/**
 * Adapt real MediaPipe multiclass ONNX logits to AIVAULT's segmentation contract.
 * This function does not run ONNX inference or download model files.
 */
export function adaptMediaPipeMulticlassLogits(logits, {
  sourceWidth, sourceHeight, sourceImageSha256, modelArtifactSha256,
  inputWidth = 256, inputHeight = 256,
} = {}) {
  if (!(logits instanceof Float32Array)) fail('模型輸出必須是 Float32Array logits');
  if (!Number.isSafeInteger(inputWidth) || !Number.isSafeInteger(inputHeight) ||
      inputWidth < 1 || inputHeight < 1 || inputWidth * inputHeight > 1_000_000) fail('模型輸出尺寸不合法');
  if (logits.length !== inputWidth * inputHeight * 6) fail('模型 logits 長度必須符合 H×W×6');
  if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight) ||
      sourceWidth < 1 || sourceHeight < 1 || sourceWidth * sourceHeight > 40_000_000) fail('來源影像尺寸不合法');
  if (!SHA256.test(sourceImageSha256 ?? '')) fail('必須提供來源影像 SHA-256');
  if (!SHA256.test(modelArtifactSha256 ?? '')) fail('必須提供模型檔案 SHA-256');
  if (modelArtifactSha256.toLowerCase() !== MEDIAPIPE_MULTICLASS_MODEL.artifactSha256) {
    fail('模型檔案 SHA-256 與已審核版本不符');
  }

  const lowLabels = new Uint8Array(inputWidth * inputHeight);
  const lowConfidence = new Float32Array(inputWidth * inputHeight);
  for (let pixel = 0; pixel < lowLabels.length; pixel++) {
    const offset = pixel * 6;
    let max = -Infinity, best = 0;
    for (let cls = 0; cls < 6; cls++) {
      const value = logits[offset + cls];
      if (!Number.isFinite(value)) fail(`模型 logits 第 ${pixel} 個像素含非有限值`);
      if (value > max) { max = value; best = cls; }
    }
    let denominator = 0;
    for (let cls = 0; cls < 6; cls++) denominator += Math.exp(logits[offset + cls] - max);
    lowLabels[pixel] = MODEL_TO_AIVAULT_LABEL[best];
    lowConfidence[pixel] = 1 / denominator;
  }

  const labels = new Uint8Array(sourceWidth * sourceHeight);
  const confidence = new Float32Array(sourceWidth * sourceHeight);
  for (let y = 0; y < sourceHeight; y++) {
    const sourceY = Math.min(inputHeight - 1, Math.floor((y + 0.5) * inputHeight / sourceHeight));
    for (let x = 0; x < sourceWidth; x++) {
      const sourceX = Math.min(inputWidth - 1, Math.floor((x + 0.5) * inputWidth / sourceWidth));
      const from = sourceY * inputWidth + sourceX;
      const to = y * sourceWidth + x;
      labels[to] = lowLabels[from];
      confidence[to] = lowConfidence[from];
    }
  }

  return validateSegmentationResult({
    width: sourceWidth, height: sourceHeight, labels, confidence, sourceImageSha256,
    model: { id: MEDIAPIPE_MULTICLASS_MODEL.id, version: MEDIAPIPE_MULTICLASS_MODEL.version, status: 'MODEL_INFERENCE' },
  }, { expectedWidth: sourceWidth, expectedHeight: sourceHeight, expectedSourceSha256: sourceImageSha256 });
}
