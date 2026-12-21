/**
 * DH-62 — integrated singing benchmark and corpus coverage orchestration.
 * Scores supplied predictions and separately audits reviewed corpus profiles.
 */
import { evaluateDH54SingingBenchmark } from "./dh54-singing-benchmark-evaluator.mjs";
import { auditDH56SingingCorpusCoverage } from "./dh56-singing-corpus-coverage.mjs";

export const DH62_SCHEMA = "aivault.dh62.integrated-singing-benchmark.v1";
const DH61_SCHEMA = "aivault.dh61.nmf-benchmark-prediction-adapter.v1";
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

function normalizePredictions(predictions) {
  if (!Array.isArray(predictions)) fail("DH62_PREDICTIONS_ARRAY_REQUIRED");
  let dh61AdaptedCount = 0;
  const normalized = predictions.map((item, index) => {
    if (!item || typeof item !== "object") fail("DH62_PREDICTION_INVALID_" + index);
    if (item.schema !== DH61_SCHEMA) return item;
    const prediction = item.benchmarkPrediction;
    if (!prediction || typeof prediction !== "object") fail("DH62_DH61_ALIGNMENT_REQUIRED_" + index);
    if (item.sampleId !== prediction.sampleId ||
        typeof item.sourceAudioSha256 !== "string" ||
        item.sourceAudioSha256.toLowerCase() !== prediction.sourceAudioSha256?.toLowerCase()) {
      fail("DH62_DH61_PREDICTION_PROVENANCE_MISMATCH_" + index);
    }
    dh61AdaptedCount++;
    return prediction;
  });
  return { normalized, dh61AdaptedCount, directPredictionCount: predictions.length - dh61AdaptedCount };
}

/**
 * profiles are optional; an omitted profile list is treated as zero reviewed
 * profiles and all eligible sample IDs are reported as missing metadata.
 * DH61 adapter outputs may be supplied directly in predictions; they must
 * contain a validated benchmarkPrediction (alignment supplied by caller).
 */
export function evaluateDH62IntegratedSingingBenchmark({
  manifest, split, references, predictions, profiles = []
}, options = {}) {
  const corpusCoverage = auditDH56SingingCorpusCoverage({ manifest, split, profiles });
  const normalized = normalizePredictions(predictions);
  const benchmark = evaluateDH54SingingBenchmark({
    manifest, split, references, predictions: normalized.normalized
  }, options);
  return Object.freeze({
    schema: DH62_SCHEMA,
    evaluator: "AIVAULT_DH62_INTEGRATED_SINGING_BENCHMARK_AND_CORPUS_AUDIT",
    corpusCoverage,
    benchmark,
    predictionSources: Object.freeze({
      totalPredictionCount: predictions.length,
      directDH54PredictionCount: normalized.directPredictionCount,
      dh61NmfAdapterPredictionCount: normalized.dh61AdaptedCount,
      dh61AdapterRunsNmfOrAsr: false,
      vocalIsolationEstablished: false
    }),
    claims: Object.freeze({
      modelInferencePerformed: false,
      trainingPerformed: false,
      realWorldAccuracyEstablished: false,
      rightsGated: benchmark.claims.rightsGated,
      speakerDisjoint: benchmark.claims.speakerDisjoint,
      syntheticSamplesCountedAsReal: false
    }),
    limitations: Object.freeze([
      "DH-62 orchestrates DH-54 scoring and DH-56 metadata coverage; it does not train or infer a model.",
      "DH-61 candidate-stem outputs are only accepted when a caller-provided alignment is present; this does not prove vocal isolation.",
      "DH-56 profiles are human-reviewed declarations and are not independently verified from audio.",
      "Audio SHA-256 fields are compared as caller-supplied provenance bindings, not recomputed from audio bytes.",
      "Synthetic fixtures and successful CI runs do not establish real-world singing accuracy."
    ])
  });
}
