const LABELS = Object.freeze({
  0: 'background', 1: 'skin', 2: 'hair', 3: 'upper_clothing',
  4: 'lower_clothing', 5: 'footwear', 6: 'accessory', 7: 'uncertain_foreground', 8: 'clothing_unclassified',
});
const SHA256 = /^[a-f0-9]{64}$/i;
function fail(message) { throw new TypeError(message); }

/** Validate a model-produced semantic human-part label map. Does not perform segmentation. */
export function validateSegmentationResult(result, {
  expectedWidth, expectedHeight, expectedSourceSha256,
  maxPixels = 40_000_000, requireConfidence = false,
} = {}) {
  if (!result || typeof result !== 'object') fail('分割結果必須是物件');
  const { width, height, labels, labelMap, mask, sourceImageSha256, model } = result;
  const pixelLabels = labels ?? labelMap ?? mask;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) fail('分割結果尺寸必須是正整數');
  const pixelCount = width * height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount > maxPixels) fail('分割結果像素數超出限制');
  if (expectedWidth !== undefined && width !== expectedWidth) fail('分割結果寬度與來源影像不一致');
  if (expectedHeight !== undefined && height !== expectedHeight) fail('分割結果高度與來源影像不一致');
  if (!(pixelLabels instanceof Uint8Array) || pixelLabels.length !== pixelCount) fail('標籤遮罩必須是長度等於寬×高的 Uint8Array');
  if (!SHA256.test(sourceImageSha256 ?? '')) fail('必須提供來源影像 SHA-256');
  if (expectedSourceSha256 && sourceImageSha256.toLowerCase() !== expectedSourceSha256.toLowerCase()) fail('分割結果來源 SHA-256 與指定來源不一致');
  if (!model || typeof model.id !== 'string' || !model.id.trim() || typeof model.version !== 'string' || !model.version.trim()) fail('必須提供模型 ID 與版本');
  if (model.status !== 'MODEL_INFERENCE') fail('結果必須標示為實際模型推論，不接受示範或人工填入狀態');
  if (requireConfidence && !(result.confidence instanceof Float32Array)) fail('此流程要求逐像素 Float32Array 信心值');
  if (result.confidence !== undefined) {
    if (!(result.confidence instanceof Float32Array) || result.confidence.length !== pixelCount) fail('信心值必須是與標籤遮罩等長的 Float32Array');
    for (let i = 0; i < result.confidence.length; i++) {
      const value = result.confidence[i];
      if (!Number.isFinite(value) || value < 0 || value > 1) fail(`第 ${i} 個像素的信心值不在 0 至 1 範圍`);
    }
  }
  const counts = Object.fromEntries(Object.values(LABELS).map(name => [name, 0]));
  for (let i = 0; i < pixelLabels.length; i++) {
    const label = pixelLabels[i];
    if (!Object.hasOwn(LABELS, label)) fail(`第 ${i} 個像素含有未定義標籤 ${label}`);
    counts[LABELS[label]]++;
  }
  const foregroundPixels = pixelCount - counts.background;
  return Object.freeze({
    contractVersion: 'aivault-human-segmentation-v1', width, height, pixelCount,
    foregroundPixels, foregroundRatio: Number((foregroundPixels / pixelCount).toFixed(6)),
    labelCounts: Object.freeze(counts), sourceImageSha256: sourceImageSha256.toLowerCase(),
    model: Object.freeze({ id: model.id, version: model.version, status: model.status }),
    confidenceProvided: result.confidence !== undefined, confidence: result.confidence, mask: pixelLabels,
    validation: 'SEGMENTATION_RESULT_CONTRACT_VALIDATED', inferencePerformedByValidator: false,
  });
}
export const HUMAN_SEGMENTATION_LABELS = LABELS;
