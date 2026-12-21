/**
 * DH-51 — CPU-first singing lip-sync orchestration.
 * Composes DH-47 alignment, DH-48 visemes, DH-49 articulation analysis and DH-50 evaluation.
 * It does not train models, separate vocals, or render a face.
 */
import { buildDH48VisemeTimeline } from "./dh48-native-viseme-bridge.mjs";
import { buildDH49SingingArticulation } from "./dh49-singing-articulation.mjs";
import { evaluateDH50Alignment } from "./dh50-alignment-evaluation.mjs";

export const DH51_SCHEMA="aivault.dh51.singing-lipsync-package.v1";
const validHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/i.test(value);
const fail=code=>{throw new TypeError(code)};

/**
 * alignment: actual DH-47 result (targetIndex-bearing segments).
 * acoustic: DH-42 CPU descriptor consumed by DH-49.
 * gold: independently reviewed DH-50 evaluation package.
 */
export function buildDH51SingingLipSyncPackage({alignment,acoustic,gold,options={}}={}){
 if(alignment?.schema!=="aivault.dh47.forced-alignment.v1")fail("DH51_DH47_ALIGNMENT_REQUIRED");
 if(acoustic?.method!=="CPU_STFT_MEL_AUTOCORRELATION")fail("DH51_DH42_ACOUSTIC_DESCRIPTOR_REQUIRED");
 if(!validHash(alignment.sourceAudioSha256)||!validHash(acoustic.sourceAudioSha256))fail("DH51_SOURCE_AUDIO_HASH_REQUIRED");
 if(alignment.sourceAudioSha256.toLowerCase()!==acoustic.sourceAudioSha256.toLowerCase())throw new Error("DH51_ALIGNMENT_ACOUSTIC_HASH_MISMATCH");
 if(!Array.isArray(alignment.segments)||!alignment.segments.length)fail("DH51_ALIGNMENT_SEGMENTS_REQUIRED");
 if(!Array.isArray(acoustic.frames)||!acoustic.frames.length)fail("DH51_ACOUSTIC_FRAMES_REQUIRED");
 if(!Number.isFinite(acoustic.durationMs)||acoustic.durationMs<=0||!Number.isFinite(acoustic.hopMs)||acoustic.hopMs<=0)
  fail("DH51_ACOUSTIC_TIMING_REQUIRED");
 const visemes=buildDH48VisemeTimeline(alignment,{
  durationMs:acoustic.durationMs,attackMs:options.attackMs??24,releaseMs:options.releaseMs??42,
  customMap:options.customMap??{}
 });
 const articulation=buildDH49SingingArticulation(visemes,acoustic,{
  sustainThresholdMs:options.sustainThresholdMs??180
 });
 const evaluation=gold?evaluateDH50Alignment(alignment,gold,{trainingProvenance:options.trainingProvenance??{}}):null;
 if(articulation.sourceAudioSha256!==visemes.sourceAudioSha256)throw new Error("DH51_INTERNAL_AUDIO_PROVENANCE_MISMATCH");
 return Object.freeze({
  schema:DH51_SCHEMA,mode:"CPU_FIRST_SINGING_LIPSYNC_PIPELINE",
  sourceAudioSha256:alignment.sourceAudioSha256.toLowerCase(),
  durationSeconds:visemes.durationSeconds,
  stages:Object.freeze({
   dh47:{status:"INPUT_ALIGNMENT_ACCEPTED",method:alignment.method??null,targetPhoneCount:alignment.targetPhoneCount??alignment.segments.length},
   dh48:{status:visemes.status,visemeCount:visemes.visemeTracks.length,phonemeCount:visemes.phonemeCount},
   dh49:{status:"ACOUSTIC_ARTICULATION_ANALYZED",summary:articulation.summary},
   dh50:{status:evaluation?"EVALUATION_COMPLETED":"NOT_RUN_NO_GOLD_PACKAGE"}
  }),
  animation:Object.freeze({
   visemeTracks:visemes.visemeTracks,
   phonemeEvents:visemes.phonemeEvents,
   auxiliaryTracks:articulation.auxiliaryTracks,
   status:"TIMING_AND_CONTROL_DATA_ONLY_NOT_RENDERED"
  }),
  articulation,evaluation,
  limitations:Object.freeze([
   "DH47_IS_FORCED_ALIGNMENT_NOT_AUTOMATIC_TRANSCRIPTION",
   "DH48_PHONE_TO_VISEME_MAPPING_IS_RULE_BASED_APPROXIMATION",
   "DH49_F0_AND_RMS_MAY_INCLUDE_ACCOMPANIMENT",
   "NO_VOCAL_SOURCE_SEPARATION_OR_SINGING_CLASSIFIER",
   "JAW_OPEN_CURVE_REQUIRES_EXPLICIT_RIG_MAPPING",
   "NO_FACIAL_MESH_DEFORMATION_OR_BROWSER_RENDERING",
   "DH50_METRICS_REQUIRE_INDEPENDENT_REVIEWED_GOLD_ANNOTATIONS",
   "NO_REAL_SINGING_CORPUS_PERFORMANCE_CLAIM"
  ])
 });
}
