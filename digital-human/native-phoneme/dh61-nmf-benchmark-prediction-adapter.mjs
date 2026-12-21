/**
 * DH-61 — adapt DH-60 candidate stems into DH-42 singing-frame evidence and
 * an optional DH-54-compatible prediction record.
 * Does not transcribe lyrics or perform forced alignment.
 */
import { analyzeSpectrum } from "./dh42-cpu-spectrum-core.mjs";
export const DH61_SCHEMA="aivault.dh61.nmf-benchmark-prediction-adapter.v1";
const fail=code=>{const e=new TypeError(code);e.code=code;throw e;};
const finite=Number.isFinite;
const validHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/i.test(value);
const isPcm=value=>value instanceof Float32Array||value instanceof Float64Array;
function median(values){
  if(!values.length)return null;
  const sorted=values.slice().sort((a,b)=>a-b),mid=sorted.length>>1;
  return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;
}
function summarize(frames){
  const voiced=frames.filter(frame=>frame.voiced&&finite(frame.f0Hz)&&frame.f0Hz>0);
  return Object.freeze({
    frameCount:frames.length,
    voicedFrameCount:voiced.length,
    voicedFrameRatio:frames.length?Number((voiced.length/frames.length).toFixed(6)):0,
    medianF0Hz:median(voiced.map(frame=>frame.f0Hz))===null?null:Number(median(voiced.map(frame=>frame.f0Hz)).toFixed(2)),
    medianF0Confidence:median(voiced.map(frame=>frame.f0Confidence).filter(finite))===null?null:Number(median(voiced.map(frame=>frame.f0Confidence).filter(finite)).toFixed(4))
  });
}
function validateAlignment(alignment,sampleId,sourceHash,durationMs){
  if(!alignment||typeof alignment!=="object")return null;
  if(alignment.sampleId!==sampleId)fail("DH61_ALIGNMENT_SAMPLE_ID_MISMATCH");
  if(!validHash(alignment.sourceAudioSha256)||alignment.sourceAudioSha256.toLowerCase()!==sourceHash.toLowerCase())fail("DH61_ALIGNMENT_SOURCE_HASH_MISMATCH");
  if(typeof alignment.method!=="string"||!alignment.method.trim())fail("DH61_ALIGNMENT_METHOD_REQUIRED");
  if(!Array.isArray(alignment.units)||!alignment.units.length)fail("DH61_ALIGNMENT_UNITS_REQUIRED");
  let previousEnd=0;
  const units=alignment.units.map((unit,index)=>{
    if(!unit||typeof unit.phone!=="string"||!unit.phone.trim()||!finite(unit.startMs)||!finite(unit.endMs)||
      unit.startMs<0||unit.endMs<=unit.startMs||unit.endMs>durationMs||unit.startMs<previousEnd){
      fail("DH61_ALIGNMENT_UNIT_INVALID_"+index);
    }
    previousEnd=unit.endMs;
    return Object.freeze({startMs:unit.startMs,endMs:unit.endMs,phone:unit.phone});
  });
  return Object.freeze({method:alignment.method,units:Object.freeze(units)});
}

/**
 * sampleId is the stable corpus sample ID. Alignment is optional; if present,
 * it must carry the same sample ID and exact original-mixture SHA-256.
 */
export function buildDH61NmfBenchmarkPrediction(separation,{sampleId,alignment=null,acoustic={}}={}){
  if(!separation||separation.schema!=="aivault.dh60.nmf-vocal-candidate.v1")fail("DH61_DH60_RESULT_REQUIRED");
  if(!isPcm(separation.vocalsCandidate)||!isPcm(separation.accompanimentCandidate))fail("DH61_FLOAT_PCM_CANDIDATES_REQUIRED");
  if(separation.vocalsCandidate.length<1||separation.vocalsCandidate.length!==separation.accompanimentCandidate.length)fail("DH61_CANDIDATE_LENGTH_MISMATCH");
  if(!validHash(separation.sourceAudioSha256))fail("DH61_SOURCE_HASH_REQUIRED");
  if(typeof sampleId!=="string"||!sampleId.trim())fail("DH61_SAMPLE_ID_REQUIRED");
  const sampleRate=separation.sampleRate;
  if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)fail("DH61_SAMPLE_RATE_INVALID");
  const durationMs=separation.vocalsCandidate.length/sampleRate*1000;
  if(durationMs>8000)fail("DH61_DURATION_LIMIT_8_SECONDS");
  const featureOptions={...acoustic,sampleRate};
  const vocal=analyzeSpectrum(separation.vocalsCandidate,featureOptions);
  const accompaniment=analyzeSpectrum(separation.accompanimentCandidate,featureOptions);
  if(vocal.frames.length!==accompaniment.frames.length)fail("DH61_FEATURE_FRAME_ALIGNMENT_FAILED");
  const checkedAlignment=validateAlignment(alignment,sampleId,separation.sourceAudioSha256,vocal.durationMs);
  const benchmarkPrediction=checkedAlignment?Object.freeze({
    sampleId,
    sourceAudioSha256:separation.sourceAudioSha256.toLowerCase(),
    units:checkedAlignment.units,
    frames:Object.freeze(vocal.frames.map(frame=>Object.freeze({
      centerMs:frame.centerMs,
      voiced:frame.voiced,
      f0Hz:frame.f0Hz,
      f0Confidence:frame.f0Confidence
    })))
  }):null;
  return Object.freeze({
    schema:DH61_SCHEMA,
    engine:"AIVAULT_DH61_DH60_DH42_LOCAL_ADAPTER",
    sampleId,
    sourceAudioSha256:separation.sourceAudioSha256.toLowerCase(),
    sampleRate,
    durationMs:vocal.durationMs,
    acousticConfig:Object.freeze({
      method:vocal.method,frameMs:vocal.frameMs,hopMs:vocal.hopMs,
      frameSize:vocal.frameSize,hopSize:vocal.hopSize,nfft:vocal.nfft,melBins:vocal.melBins
    }),
    summaries:Object.freeze({
      vocalsCandidate:summarize(vocal.frames),
      accompanimentCandidate:summarize(accompaniment.frames)
    }),
    frames:Object.freeze({
      vocalsCandidate:Object.freeze(vocal.frames),
      accompanimentCandidate:Object.freeze(accompaniment.frames)
    }),
    alignment:checkedAlignment?Object.freeze({method:checkedAlignment.method,unitCount:checkedAlignment.units.length}):null,
    benchmarkPrediction,
    status:checkedAlignment?"DH54_COMPATIBLE_PREDICTION_INPUT_NOT_EVALUATED":"ACOUSTIC_FEATURES_READY_ALIGNMENT_NOT_PROVIDED",
    limitations:Object.freeze([
      "DH-61 analyzes the DH-60 candidate output; it does not prove vocal isolation or remove accompaniment leakage.",
      "F0 may still follow sustained instruments, harmonics or artifacts in the candidate stem.",
      "Phone units are passed through from caller-supplied alignment; no ASR or forced alignment is performed.",
      "No vibrato detector, speaker identification, gold-reference evaluation or lip-sync rendering is included.",
      "DH-54 evaluation must still enforce its independent rights, reviewer, speaker-split and gold-reference gates."
    ])
  });
}
