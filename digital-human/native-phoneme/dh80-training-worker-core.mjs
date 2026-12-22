import { trainDh80CtcFromVerifiedAudio } from "./dh80-source-audio-verification.mjs";
import { serializeDh79Checkpoint } from "./dh79-checkpoint-integrity.mjs";

export const DH80_WORKER_PCM_BINDING =
  "WORKBENCH_CALLER_ASSERTED_DECODED_PCM_PAIRED_WITH_SOURCE_BYTES_NOT_INDEPENDENTLY_VERIFIED";

/**
 * CPU training is isolated in a module worker so the page remains responsive.
 * The workbench decodes the exact SHA-256-verified source bytes, then transfers
 * both those bytes and their derived PCM together to this worker.
 */
export async function runDh80TrainingWorkerTask({
  manifest, pcmBySampleId, sourceAudioBytesBySampleId, trainingOptions = {}
} = {}) {
  const trained = await trainDh80CtcFromVerifiedAudio(
    manifest, pcmBySampleId, sourceAudioBytesBySampleId, trainingOptions
  );
  const training = trained.training?.model ? Object.freeze({
    ...trained.training,
    provenance: Object.freeze({
      ...trained.training.provenance,
      sourceAudioIndependentlyHashed: true,
      sourceAudioHashAlgorithm: "SHA-256",
      pcmDecodeBinding: DH80_WORKER_PCM_BINDING,
      sourceAudioVerification: Object.freeze({
        ...trained.sourceAudioVerification,
        pcmDecodeBinding: DH80_WORKER_PCM_BINDING,
        pcmDecodeBindingIndependentlyVerified: false
      })
    })
  }) : trained.training;
  const sourceAudioVerification = trained.sourceAudioVerification
    ? Object.freeze({
        ...trained.sourceAudioVerification,
        pcmDecodeBinding: DH80_WORKER_PCM_BINDING
      })
    : null;
  const checkpoint = training?.model
    ? await serializeDh79Checkpoint(training, { sourceAudioVerification })
    : null;
  return Object.freeze({
    status: trained.status,
    modelTraining: trained.modelTraining === true,
    readiness: trained.readiness,
    compiledSummary: trained.compiledSummary,
    trainingMetrics: training?.metrics ?? null,
    selection: training?.selection ?? null,
    trainingConfig: training?.trainingConfig ?? null,
    sourceAudioVerification,
    pcmDecodeBinding: DH80_WORKER_PCM_BINDING,
    pcmDecodeBindingIndependentlyVerified: false,
    checkpoint,
    audioUploaded: false,
    realCorpusVerified: false,
    deployment: false
  });
}
