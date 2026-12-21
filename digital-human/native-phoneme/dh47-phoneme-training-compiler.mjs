/**
 * DH-47 local phoneme training-frame compiler.
 * Converts rights-cleared, approved DH-39-style annotations into DH-42 log-Mel targets.
 * It prepares data only; it does not train or run a model.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
const SHA256=/^[a-f0-9]{64}$/i;
const SAMPLE_RATES=new Set([8000,16000,22050,24000,44100,48000]);
const RIGHTS=new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const CONTAINERS=new Set(["wav","flac","ogg","mp3","m4a","webm"]);
const PII=/(^|[._:-])(name|email|phone|address)([._:-]|$)/i;
function requireText(value,code){if(typeof value!=="string"||!value.trim())throw new TypeError(code);return value.trim()}
function validIsoDate(value){if(typeof value!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const date=new Date(value+"T00:00:00.000Z");return !Number.isNaN(date.getTime())&&date.toISOString().slice(0,10)===value}
function validateSample(sample,pcm,sampleRate,audioSha256){
 if(!sample||typeof sample!=="object")throw new TypeError("CORPUS_SAMPLE_REQUIRED");
 if(typeof sample.sampleId!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,127}$/.test(sample.sampleId))throw new TypeError("SAMPLE_ID_INVALID");
 const audio=sample.audio,rights=sample.rights,recording=sample.recording,annotation=sample.annotation;
 if(!audio||audio.sha256!==audioSha256||!SHA256.test(audio.sha256??""))throw new TypeError("AUDIO_HASH_MISMATCH");
 if(!Number.isInteger(audio.durationMs)||audio.durationMs<=0)throw new RangeError("AUDIO_DURATION_INVALID");
 if(Math.abs(audio.durationMs-pcm.length/sampleRate*1000)>1)throw new RangeError("AUDIO_DURATION_MISMATCH");
 if(audio.sampleRateHz!==sampleRate||!SAMPLE_RATES.has(sampleRate))throw new RangeError("SAMPLE_RATE_MISMATCH");
 if(audio.channels!==1||!CONTAINERS.has(audio.container))throw new TypeError("MONO_AUDIO_METADATA_REQUIRED");
 if(!rights||!RIGHTS.has(rights.basis)||!requireText(rights.evidenceRef,"RIGHTS_EVIDENCE_REQUIRED")||!requireText(rights.usageScope,"USAGE_SCOPE_REQUIRED")||!/\btrain(?:ing)?\b/i.test(rights.usageScope)||rights.consentConfirmed!==true)throw new Error("RIGHTS_OR_CONSENT_NOT_CONFIRMED");
 const speakerId=requireText(recording?.speakerId,"PSEUDONYMOUS_SPEAKER_REQUIRED");
 if(PII.test(speakerId))throw new TypeError("POTENTIAL_DIRECT_IDENTIFIER");
 if(!["speech","singing","mixed"].includes(recording?.mode))throw new TypeError("RECORDING_MODE_INVALID");
 if(annotation?.status!=="approved")throw new Error("ANNOTATION_NOT_APPROVED");
 requireText(annotation?.provenance?.annotatorId,"ANNOTATOR_PROVENANCE_REQUIRED");
 requireText(annotation?.provenance?.reviewerId,"REVIEWER_PROVENANCE_REQUIRED");
 if(!validIsoDate(annotation?.provenance?.annotatedOn)||!validIsoDate(annotation?.provenance?.reviewedOn))throw new TypeError("REVIEW_DATE_REQUIRED");
 if(!Array.isArray(annotation.units)||annotation.units.length===0)throw new TypeError("ANNOTATION_UNITS_REQUIRED");
 let lastEnd=-1;
 for(const [i,u] of annotation.units.entries()){
  if(!u||!Number.isFinite(u.startMs)||!Number.isFinite(u.endMs)||u.startMs<lastEnd||u.endMs<=u.startMs||u.endMs>audio.durationMs)throw new RangeError("ANNOTATION_TIME_INVALID:"+i);
  requireText(u.phone,"PHONE_LABEL_REQUIRED:"+i);
  if(!Number.isInteger(u.tone)||u.tone<1||u.tone>5)throw new RangeError("TONE_INVALID:"+i);
  if(!Number.isFinite(u.confidence)||u.confidence<0||u.confidence>1)throw new RangeError("ANNOTATION_CONFIDENCE_INVALID:"+i);
  lastEnd=u.endMs;
 }
 return {speakerId,mode:recording.mode,units:annotation.units};
}
export function compilePhonemeTrainingFrames({pcm,sampleRate,audioSha256,corpusSample,phoneInventory,frameMs=25,hopMs=10,boundaryGuardMs=15,minAnnotationConfidence=.8,melBins=40}={}){
 if(!(pcm instanceof Float32Array||pcm instanceof Float64Array)||pcm.length===0)throw new TypeError("MONO_PCM_REQUIRED");
 if(!Number.isInteger(sampleRate)||!SAMPLE_RATES.has(sampleRate))throw new RangeError("SAMPLE_RATE_UNSUPPORTED");
 if(!SHA256.test(audioSha256??""))throw new TypeError("SOURCE_AUDIO_SHA256_REQUIRED");
 if(!Array.isArray(phoneInventory)||phoneInventory.length<2||phoneInventory.some(x=>typeof x!=="string"||!x.trim())||new Set(phoneInventory).size!==phoneInventory.length)throw new TypeError("PHONE_INVENTORY_INVALID");
 if(!Number.isFinite(boundaryGuardMs)||boundaryGuardMs<0||boundaryGuardMs>100)throw new RangeError("BOUNDARY_GUARD_INVALID");
 if(!Number.isFinite(minAnnotationConfidence)||minAnnotationConfidence<0||minAnnotationConfidence>1)throw new RangeError("MIN_CONFIDENCE_INVALID");
 const metadata=validateSample(corpusSample,pcm,sampleRate,audioSha256),phoneIds=new Map(phoneInventory.map((phone,index)=>[phone,index]));
 for(const unit of metadata.units)if(!phoneIds.has(unit.phone))throw new TypeError("PHONE_NOT_IN_INVENTORY:"+unit.phone);
 const spectrum=analyzeSpectrum(pcm,{sampleRate,frameMs,hopMs,melBins});
 const frames=[],excluded={boundary:0,lowConfidence:0,unlabeled:0};
 for(const frame of spectrum.frames){
  const centerMs=frame.centerMs;
  const matches=metadata.units.filter(u=>centerMs>=u.startMs+boundaryGuardMs&&centerMs<=u.endMs-boundaryGuardMs);
  if(matches.length>1)throw new Error("OVERLAPPING_PHONE_TARGETS:"+centerMs);
  if(matches.length===0){const near=metadata.units.some(u=>centerMs>=u.startMs-boundaryGuardMs&&centerMs<=u.endMs+boundaryGuardMs);if(near)excluded.boundary++;else excluded.unlabeled++;continue}
  const unit=matches[0];
  if(unit.confidence<minAnnotationConfidence){excluded.lowConfidence++;continue}
  frames.push({timeMs:centerMs,features:frame.mel.slice(),target:{phoneId:phoneIds.get(unit.phone),phone:unit.phone,tone:unit.tone},annotationConfidence:unit.confidence});
 }
 if(!frames.length)throw new Error("NO_ELIGIBLE_TRAINING_FRAMES");
 return Object.freeze({
  schemaVersion:"1.0.0",method:"DH47_DH42_LOG_MEL_SUPERVISED_FRAME_COMPILER",
  sampleId:corpusSample.sampleId,sourceAudioSha256:audioSha256,speakerId:metadata.speakerId,recordingMode:metadata.mode,
  featureSpec:{type:"LOG_MEL",melBins,frameMs,hopMs,sampleRate,dimension:melBins},
  phoneInventory:phoneInventory.slice(),frames,
  summary:{totalSpectrumFrames:spectrum.frames.length,eligibleFrames:frames.length,excludedFrames:excluded},
  rightsGate:"PASSED_DECLARATIONS_ONLY",
  annotationGate:"APPROVED_HUMAN_ANNOTATION",
  modelTraining:false,modelInference:false,audioUploaded:false,
  limitations:["A rights/consent flag and evidence reference are declarations, not independent legal verification.","Only approved, confidence-qualified phone labels become targets.","Boundary guard drops frames near annotation edges; frame-center labels remain approximate.","This compiler creates training examples only; it does not train, validate, or deploy a model."]
 });
}
