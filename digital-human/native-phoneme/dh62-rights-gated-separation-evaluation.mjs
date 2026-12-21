/**
 * DH-62 — Rights-gated, reference-based evaluation of DH-60 separation candidates.
 * Computes SI-SDR, two-source projection SDR/SIR/SAR and mixture consistency.
 * This is an objective waveform benchmark, not a perceptual quality score.
 */
export const DH62_SCHEMA="aivault.dh62.separation-evaluation.v1";
const fail=code=>{const e=new TypeError(code);e.code=code;throw e;};
const finite=Number.isFinite;
const isPcm=value=>value instanceof Float32Array||value instanceof Float64Array;
const validHash=value=>typeof value==="string"&&/^[a-f0-9]{64}$/i.test(value);
const EPS=1e-12;
function validatePcm(value,code){
  if(!isPcm(value)||value.length<256)fail(code+"_PCM_REQUIRED");
  for(let i=0;i<value.length;i++)if(!finite(value[i])||Math.abs(value[i])>1.5)fail(code+"_PCM_SAMPLE_INVALID");
}
function dot(a,b){
  let sum=0;for(let i=0;i<a.length;i++)sum+=a[i]*b[i];return sum;
}
function energy(a){return dot(a,a);}
function db(ratio){return Number((10*Math.log10(Math.max(ratio,EPS))).toFixed(4));}
function validateReference(reference,separation,options){
  if(!reference||reference.consent!==true||reference.reviewerApproved!==true||
    reference.evaluationScope!=="SEPARATION_EVALUATION")fail("DH62_EVALUATION_RIGHTS_NOT_APPROVED");
  if(typeof reference.rightsBasis!=="string"||!reference.rightsBasis.trim()||
    typeof reference.rightsEvidenceRef!=="string"||!reference.rightsEvidenceRef.trim())fail("DH62_RIGHTS_EVIDENCE_REQUIRED");
  if(typeof reference.sampleId!=="string"||!reference.sampleId.trim())fail("DH62_SAMPLE_ID_REQUIRED");
  if(reference.sampleId!==options.sampleId)fail("DH62_SAMPLE_ID_MISMATCH");
  if(!validHash(reference.sourceAudioSha256)||reference.sourceAudioSha256.toLowerCase()!==separation.sourceAudioSha256.toLowerCase())fail("DH62_SOURCE_AUDIO_HASH_MISMATCH");
  if(!validHash(reference.vocalStemSha256)||!validHash(reference.accompanimentStemSha256))fail("DH62_REFERENCE_STEM_HASH_REQUIRED");
  validatePcm(reference.vocalPcm,"DH62_REFERENCE_VOCAL");
  validatePcm(reference.accompanimentPcm,"DH62_REFERENCE_ACCOMPANIMENT");
  if(reference.vocalPcm.length!==reference.accompanimentPcm.length)fail("DH62_REFERENCE_STEM_LENGTH_MISMATCH");
  if(reference.vocalPcm.length!==separation.vocalsCandidate.length)fail("DH62_REFERENCE_CANDIDATE_LENGTH_MISMATCH");
  if(reference.sampleRate!==separation.sampleRate)fail("DH62_SAMPLE_RATE_MISMATCH");
  return true;
}
/**
 * Two-source least-squares projection. Rejects near-collinear reference stems,
 * because target/interference attribution would otherwise be ill-conditioned.
 */
function evaluateEstimate(estimate,target,interference){
  const targetEnergy=energy(target),interferenceEnergy=energy(interference);
  if(targetEnergy<EPS||interferenceEnergy<EPS)fail("DH62_REFERENCE_SOURCE_SILENT");
  const tt=dot(target,target),ii=dot(interference,interference),ti=dot(target,interference);
  const determinant=tt*ii-ti*ti;
  if(determinant<=tt*ii*1e-6)fail("DH62_REFERENCE_STEMS_NOT_INDEPENDENT");
  const et=dot(estimate,target),ei=dot(estimate,interference);
  const alpha=(et*ii-ei*ti)/determinant;
  const beta=(ei*tt-et*ti)/determinant;
  let targetProjectionEnergy=0,interferenceProjectionEnergy=0,artifactEnergy=0;
  let targetSquared=0,estimateSquared=0;
  let siTargetDot=0;
  for(let i=0;i<estimate.length;i++){
    const projectedTarget=alpha*target[i],projectedInterference=beta*interference[i];
    const artifact=estimate[i]-projectedTarget-projectedInterference;
    targetProjectionEnergy+=projectedTarget*projectedTarget;
    interferenceProjectionEnergy+=projectedInterference*projectedInterference;
    artifactEnergy+=artifact*artifact;
    targetSquared+=target[i]*target[i];
    estimateSquared+=estimate[i]*estimate[i];
    siTargetDot+=estimate[i]*target[i];
  }
  const siScale=siTargetDot/Math.max(targetSquared,EPS);
  let siError=0,siTargetEnergy=0,scaleDependentError=0;
  for(let i=0;i<estimate.length;i++){
    const scaled=siScale*target[i],difference=estimate[i]-scaled;
    siTargetEnergy+=scaled*scaled;siError+=difference*difference;
    const direct=estimate[i]-target[i];scaleDependentError+=direct*direct;
  }
  return Object.freeze({
    siSdrDb:db(siTargetEnergy/Math.max(siError,EPS)),
    sdrDb:db(targetSquared/Math.max(scaleDependentError,EPS)),
    sirDb:db(targetProjectionEnergy/Math.max(interferenceProjectionEnergy,EPS)),
    sarDb:db((targetProjectionEnergy+interferenceProjectionEnergy)/Math.max(artifactEnergy,EPS)),
    targetScale:Number(alpha.toFixed(8)),
    interferenceScale:Number(beta.toFixed(8)),
    targetProjectionEnergy:Number(targetProjectionEnergy.toFixed(8)),
    interferenceProjectionEnergy:Number(interferenceProjectionEnergy.toFixed(8)),
    artifactEnergy:Number(artifactEnergy.toFixed(8)),
    estimateEnergy:Number(estimateSquared.toFixed(8))
  });
}
function evaluateReconstruction(vocal,accompaniment,mixture){
  let error=0,inputEnergy=0,peakError=0;
  for(let i=0;i<mixture.length;i++){
    const delta=vocal[i]+accompaniment[i]-mixture[i];
    error+=delta*delta;inputEnergy+=mixture[i]*mixture[i];peakError=Math.max(peakError,Math.abs(delta));
  }
  const rmse=Math.sqrt(error/mixture.length);
  return Object.freeze({
    rmse:Number(rmse.toFixed(8)),
    relativeRmse:Number((rmse/Math.max(Math.sqrt(inputEnergy/mixture.length),EPS)).toFixed(8)),
    peakAbsoluteError:Number(peakError.toFixed(8))
  });
}

/**
 * Requires independently supplied, rights-approved, sample-aligned isolated
 * vocal and accompaniment references for the exact original mixture.
 */
export function evaluateDH62Separation(separation,reference,options={}){
  if(!separation||separation.schema!=="aivault.dh60.nmf-vocal-candidate.v1")fail("DH62_DH60_SEPARATION_REQUIRED");
  if(!validHash(separation.sourceAudioSha256))fail("DH62_SOURCE_HASH_REQUIRED");
  if(!isPcm(separation.vocalsCandidate)||!isPcm(separation.accompanimentCandidate))fail("DH62_CANDIDATE_PCM_REQUIRED");
  if(separation.vocalsCandidate.length<256||separation.vocalsCandidate.length!==separation.accompanimentCandidate.length)fail("DH62_CANDIDATE_LENGTH_MISMATCH");
  if(!Number.isInteger(separation.sampleRate)||separation.sampleRate<8000||separation.sampleRate>48000)fail("DH62_SAMPLE_RATE_INVALID");
  if(separation.vocalsCandidate.length/separation.sampleRate>10)fail("DH62_DURATION_LIMIT_10_SECONDS");
  if(typeof options.sampleId!=="string"||!options.sampleId.trim())fail("DH62_SAMPLE_ID_REQUIRED");
  if(!isPcm(options.mixturePcm))fail("DH62_MIXTURE_PCM_REQUIRED");
  if(options.mixturePcm.length!==separation.vocalsCandidate.length)fail("DH62_MIXTURE_LENGTH_MISMATCH");
  validatePcm(options.mixturePcm,"DH62_MIXTURE");
  validatePcm(separation.vocalsCandidate,"DH62_VOCAL_CANDIDATE");
  validatePcm(separation.accompanimentCandidate,"DH62_ACCOMPANIMENT_CANDIDATE");
  validateReference(reference,separation,options);
  const vocal=evaluateEstimate(separation.vocalsCandidate,reference.vocalPcm,reference.accompanimentPcm);
  const accompaniment=evaluateEstimate(separation.accompanimentCandidate,reference.accompanimentPcm,reference.vocalPcm);
  return Object.freeze({
    schema:DH62_SCHEMA,
    engine:"AIVAULT_DH62_REFERENCE_BASED_CPU_EVALUATOR",
    sampleId:options.sampleId,
    sourceAudioSha256:separation.sourceAudioSha256.toLowerCase(),
    sampleRate:separation.sampleRate,
    durationMs:Number((separation.vocalsCandidate.length/separation.sampleRate*1000).toFixed(3)),
    metrics:Object.freeze({
      vocalsCandidate:vocal,
      accompanimentCandidate:accompaniment,
      mixtureConsistency:evaluateReconstruction(separation.vocalsCandidate,separation.accompanimentCandidate,options.mixturePcm)
    }),
    evaluationProvenance:Object.freeze({
      vocalStemSha256:reference.vocalStemSha256.toLowerCase(),
      accompanimentStemSha256:reference.accompanimentStemSha256.toLowerCase(),
      rightsBasis:reference.rightsBasis,
      rightsEvidenceRef:reference.rightsEvidenceRef,
      consent:true,reviewerApproved:true,evaluationScope:"SEPARATION_EVALUATION"
    }),
    status:"OBJECTIVE_REFERENCE_METRICS_COMPUTED_NOT_PERCEPTUALLY_VALIDATED",
    limitations:Object.freeze([
      "SI-SDR, SDR, SIR and SAR are waveform metrics and do not fully predict perceived musical quality.",
      "References must be sample-aligned, same sample rate and correspond to the exact source mixture.",
      "Stem leakage in the reference material can bias all reported metrics.",
      "No real-song benchmark is implied by synthetic tests; report per-song and aggregate distributions.",
      "This evaluator does not establish rights ownership; it validates caller-supplied approval declarations and evidence references."
    ])
  });
}
