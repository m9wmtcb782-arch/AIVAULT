/**
 * DH-51 browser workbench helpers.
 * File mapping and presentation only; no storage or network.
 */
export function mapDH51AudioFiles(manifest, fileList) {
  if (!manifest || !Array.isArray(manifest.samples)) throw new TypeError("DH51_MANIFEST_SAMPLES_REQUIRED");
  if (!fileList || typeof fileList[Symbol.iterator] !== "function") throw new TypeError("DH51_FILE_LIST_REQUIRED");
  const sampleIds = new Set(manifest.samples.map(sample => sample.sampleId));
  const filesBySampleId = Object.create(null);
  const unknownFiles = [];
  const duplicateSampleIds = [];
  for (const file of fileList) {
    if (!file || typeof file.name !== "string") {
      unknownFiles.push({ name: "", reason: "FILE_NAME_MISSING" });
      continue;
    }
    const basename = file.name.replace(/\.[^.]+$/, "");
    if (!sampleIds.has(basename)) {
      unknownFiles.push({ name: file.name, reason: "FILENAME_MUST_MATCH_SAMPLE_ID" });
      continue;
    }
    if (Object.hasOwn(filesBySampleId, basename)) {
      duplicateSampleIds.push(basename);
      continue;
    }
    filesBySampleId[basename] = file;
  }
  const missingSampleIds = [...sampleIds].filter(sampleId => !filesBySampleId[sampleId]);
  return {
    filesBySampleId,
    missingSampleIds,
    duplicateSampleIds: [...new Set(duplicateSampleIds)].sort(),
    unknownFiles,
    ready: duplicateSampleIds.length === 0 && Object.keys(filesBySampleId).length >= 3
  };
}

export function summarizeDH51TrainingResult(result) {
  if (!result?.model || !result?.testMetrics || !result?.split) {
    throw new TypeError("DH51_TRAINING_RESULT_INVALID");
  }
  return {
    status: result.status,
    sampleCount: result.split.trainSampleIds.length +
      result.split.validationSampleIds.length + result.split.testSampleIds.length,
    trainSampleCount: result.split.trainSampleIds.length,
    validationSampleCount: result.split.validationSampleIds.length,
    testSampleCount: result.split.testSampleIds.length,
    speakerSplit: result.split.speakerIds,
    testMetrics: result.testMetrics,
    validationMetrics: result.validationMetrics,
    epochsCompleted: result.history?.length ?? 0,
    labelCount: result.model.labels?.length ?? 0,
    checkpointReady: result.model.training?.trainingStatus === "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW"
  };
}
