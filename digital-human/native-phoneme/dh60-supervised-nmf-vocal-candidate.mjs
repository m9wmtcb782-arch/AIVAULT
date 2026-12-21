/**
 * DH-60 — AIVAULT-owned CPU supervised NMF vocal-candidate separation baseline.
 * Learns nonnegative spectral dictionaries from rights-approved isolated stems.
 * This is an experimental source-separation baseline, not a production vocal model.
 */
export const DH60_MODEL_SCHEMA = "aivault.dh60.supervised-nmf-model.v1";
export const DH60_RESULT_SCHEMA = "aivault.dh60.nmf-vocal-candidate.v1";
const EPS = 1e-9;
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };
const finite = Number.isFinite;
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/i.test(value);
const isPcm = value => value instanceof Float32Array || value instanceof Float64Array;

function validatePcm(pcm, codePrefix="DH60") {
  if (!isPcm(pcm) || pcm.length < 1) fail(codePrefix+"_MONO_FLOAT_PCM_REQUIRED");
  for (let i=0;i<pcm.length;i++) if (!finite(pcm[i]) || Math.abs(pcm[i])>1) fail(codePrefix+"_PCM_SAMPLE_INVALID");
}
function validateConfig(sampleRate,nfft,hopSize) {
  if (!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>48000) fail("DH60_SAMPLE_RATE_INVALID");
  if (!Number.isInteger(nfft)||nfft<256||nfft>2048||(nfft&(nfft-1))!==0) fail("DH60_NFFT_INVALID");
  if (!Number.isInteger(hopSize)||hopSize<1||hopSize>nfft/2) fail("DH60_HOP_SIZE_INVALID");
}
function fft(re,im,inverse=false) {
  const n=re.length;
  for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
  for(let len=2;len<=n;len<<=1){
    const angle=(inverse?2:-2)*Math.PI/len,wr0=Math.cos(angle),wi0=Math.sin(angle);
    for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let j=0;j<len/2;j++){
      const u=i+j,v=u+len/2,tr=wr*re[v]-wi*im[v],ti=wr*im[v]+wi*re[v];
      re[v]=re[u]-tr;im[v]=im[u]-ti;re[u]+=tr;im[u]+=ti;
      const nw=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=nw;
    }}
  }
  if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
function makeWindow(nfft) {
  return Float64Array.from({length:nfft},(_,i)=>Math.sqrt(Math.max(1e-8,.5-.5*Math.cos(2*Math.PI*(i+.5)/nfft))));
}
function stft(pcm,nfft,hopSize) {
  const bins=nfft/2+1,frameCount=Math.ceil(pcm.length/hopSize),window=makeWindow(nfft);
  const frames=[];
  for(let t=0;t<frameCount;t++){
    const re=new Float64Array(nfft),im=new Float64Array(nfft),start=t*hopSize;
    for(let i=0;i<nfft&&start+i<pcm.length;i++)re[i]=pcm[start+i]*window[i];
    fft(re,im);
    const mag=new Float64Array(bins);
    for(let k=0;k<bins;k++)mag[k]=Math.hypot(re[k],im[k]);
    frames.push({re,im,mag});
  }
  return {frames,bins,window};
}
function istftMasked(spectrum,masks,pcmLength,nfft,hopSize,window) {
  const output=new Float32Array(pcmLength),normalizer=new Float64Array(pcmLength);
  for(let t=0;t<spectrum.frames.length;t++){
    const re=new Float64Array(nfft),im=new Float64Array(nfft),source=spectrum.frames[t],mask=masks[t];
    for(let k=0;k<spectrum.bins;k++){
      re[k]=source.re[k]*mask[k];im[k]=source.im[k]*mask[k];
      if(k>0&&k<nfft/2){re[nfft-k]=re[k];im[nfft-k]=-im[k];}
    }
    fft(re,im,true);
    const start=t*hopSize;
    for(let i=0;i<nfft&&start+i<pcmLength;i++){
      const index=start+i,w=window[i];output[index]+=re[i]*w;normalizer[index]+=w*w;
    }
  }
  for(let i=0;i<pcmLength;i++)output[i]=normalizer[i]>EPS?output[i]/normalizer[i]:0;
  return output;
}
function seededRandom(seed) {
  let state=seed>>>0||0x9e3779b9;
  return ()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return (state/4294967296)*.9+.05;};
}
function fitDictionary(frames,bins,rank,iterations,seed) {
  const count=frames.length,random=seededRandom(seed);
  const W=Array.from({length:bins},()=>Float64Array.from({length:rank},()=>random()));
  const H=Array.from({length:rank},()=>Float64Array.from({length:count},()=>.1+random()));
  for(let iteration=0;iteration<iterations;iteration++){
    const WtV=Array.from({length:rank},()=>new Float64Array(count));
    const WtW=Array.from({length:rank},()=>new Float64Array(rank));
    for(let k=0;k<rank;k++){
      for(let t=0;t<count;t++){let sum=0;for(let f=0;f<bins;f++)sum+=W[f][k]*frames[t][f];WtV[k][t]=sum;}
      for(let j=0;j<rank;j++){let sum=0;for(let f=0;f<bins;f++)sum+=W[f][k]*W[f][j];WtW[k][j]=sum;}
    }
    for(let k=0;k<rank;k++)for(let t=0;t<count;t++){
      let denominator=EPS;for(let j=0;j<rank;j++)denominator+=WtW[k][j]*H[j][t];
      H[k][t]*=WtV[k][t]/denominator;
    }
    const HHt=Array.from({length:rank},()=>new Float64Array(rank));
    for(let k=0;k<rank;k++)for(let j=0;j<rank;j++){let sum=0;for(let t=0;t<count;t++)sum+=H[k][t]*H[j][t];HHt[k][j]=sum;}
    const VHt=Array.from({length:bins},()=>new Float64Array(rank));
    for(let f=0;f<bins;f++)for(let k=0;k<rank;k++){let sum=0;for(let t=0;t<count;t++)sum+=frames[t][f]*H[k][t];VHt[f][k]=sum;}
    for(let f=0;f<bins;f++)for(let k=0;k<rank;k++){
      let denominator=EPS;for(let j=0;j<rank;j++)denominator+=W[f][j]*HHt[j][k];
      W[f][k]*=VHt[f][k]/denominator;
    }
    for(let k=0;k<rank;k++){
      let norm=0;for(let f=0;f<bins;f++)norm+=W[f][k];
      norm=Math.max(norm,EPS);
      for(let f=0;f<bins;f++)W[f][k]/=norm;
      for(let t=0;t<count;t++)H[k][t]*=norm;
    }
  }
  return W.map(row=>Array.from(row));
}
function validateRightsPair(pair,index,sampleRate,nfft,hopSize) {
  if(!pair||pair.consent!==true||pair.reviewerApproved!==true||pair.usageScope!=="MODEL_TRAINING") fail("DH60_TRAINING_RIGHTS_NOT_APPROVED_"+index);
  if(typeof pair.rightsBasis!=="string"||!pair.rightsBasis.trim()||typeof pair.rightsEvidenceRef!=="string"||!pair.rightsEvidenceRef.trim()) fail("DH60_RIGHTS_EVIDENCE_REQUIRED_"+index);
  if(typeof pair.sampleId!=="string"||!pair.sampleId.trim()) fail("DH60_SAMPLE_ID_REQUIRED_"+index);
  if(!validHash(pair.sourceAudioSha256)||!validHash(pair.vocalStemSha256)||!validHash(pair.accompanimentStemSha256)) fail("DH60_TRAINING_HASH_REQUIRED_"+index);
  validatePcm(pair.vocalPcm,"DH60_TRAINING");
  validatePcm(pair.accompanimentPcm,"DH60_TRAINING");
  if(pair.vocalPcm.length!==pair.accompanimentPcm.length) fail("DH60_TRAINING_STEM_LENGTH_MISMATCH_"+index);
  if(pair.vocalPcm.length/sampleRate>4) fail("DH60_TRAINING_SAMPLE_LIMIT_4_SECONDS_"+index);
  return true;
}

/**
 * Train separate vocal/accompaniment spectral dictionaries from approved stems.
 * This is supervised NMF; it does not train a neural network.
 */
export function trainDH60NmfDictionary(trainingPairs,options={}) {
  const sampleRate=options.sampleRate,nfft=options.nfft??512,hopSize=options.hopSize??128;
  const rank=options.rank??3,iterations=options.iterations??12,seed=options.seed??20261221;
  validateConfig(sampleRate,nfft,hopSize);
  if(!Array.isArray(trainingPairs)||trainingPairs.length<2||trainingPairs.length>4) fail("DH60_TRAINING_PAIR_COUNT_2_TO_4_REQUIRED");
  if(!Number.isInteger(rank)||rank<1||rank>4) fail("DH60_RANK_1_TO_4_REQUIRED");
  if(!Number.isInteger(iterations)||iterations<1||iterations>30) fail("DH60_ITERATIONS_1_TO_30_REQUIRED");
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff) fail("DH60_SEED_INVALID");
  const ids=new Set(),sourceHashes=new Set(),vocalFrames=[],instrumentFrames=[],provenance=[];
  let totalFrames=0;
  for(let i=0;i<trainingPairs.length;i++){
    const pair=trainingPairs[i];validateRightsPair(pair,i,sampleRate,nfft,hopSize);
    if(ids.has(pair.sampleId)||sourceHashes.has(pair.sourceAudioSha256.toLowerCase())) fail("DH60_DUPLICATE_TRAINING_SAMPLE_"+i);
    ids.add(pair.sampleId);sourceHashes.add(pair.sourceAudioSha256.toLowerCase());
    const v=stft(pair.vocalPcm,nfft,hopSize),a=stft(pair.accompanimentPcm,nfft,hopSize);
    if(v.bins!==a.bins||v.frames.length!==a.frames.length) fail("DH60_TRAINING_FEATURE_SHAPE_MISMATCH_"+i);
    totalFrames+=v.frames.length;
    if(totalFrames>1600) fail("DH60_TRAINING_FRAME_BUDGET_EXCEEDED");
    for(const frame of v.frames)vocalFrames.push(frame.mag);
    for(const frame of a.frames)instrumentFrames.push(frame.mag);
    provenance.push(Object.freeze({
      sampleId:pair.sampleId,
      sourceAudioSha256:pair.sourceAudioSha256.toLowerCase(),
      vocalStemSha256:pair.vocalStemSha256.toLowerCase(),
      accompanimentStemSha256:pair.accompanimentStemSha256.toLowerCase(),
      rightsBasis:pair.rightsBasis,
      rightsEvidenceRef:pair.rightsEvidenceRef,
      consent:true,reviewerApproved:true,usageScope:"MODEL_TRAINING"
    }));
  }
  const bins=nfft/2+1;
  const vocalBasis=fitDictionary(vocalFrames,bins,rank,iterations,seed);
  const accompanimentBasis=fitDictionary(instrumentFrames,bins,rank,iterations,seed^0xa5a5a5a5);
  return Object.freeze({
    schema:DH60_MODEL_SCHEMA,
    engine:"AIVAULT_DH60_CPU_SUPERVISED_NMF",
    sampleRate,nfft,hopSize,bins,rank,iterations,seed,
    vocalBasis,accompanimentBasis,
    trainingProvenance:Object.freeze(provenance),
    weightsVerified:false,
    modelStatus:"EXPERIMENTAL_DICTIONARY_TRAINED_FROM_APPROVED_STEMS",
    limitations:Object.freeze([
      "This is a small supervised spectral NMF baseline, not a neural source-separation model.",
      "Generalization depends on representative rights-approved vocal and accompaniment stems.",
      "Magnitude-domain masking reuses mixture phase and may create leakage or musical artifacts.",
      "No real-song benchmark or perceptual listening evaluation is implied by synthetic tests."
    ])
  });
}
function validateModel(model,sampleRate,nfft,hopSize) {
  if(!model||model.schema!==DH60_MODEL_SCHEMA)fail("DH60_MODEL_SCHEMA_INVALID");
  if(model.sampleRate!==sampleRate||model.nfft!==nfft||model.hopSize!==hopSize)fail("DH60_MODEL_CONFIG_MISMATCH");
  const bins=nfft/2+1,rank=model.rank;
  if(!Number.isInteger(rank)||rank<1||rank>4)fail("DH60_MODEL_RANK_INVALID");
  for(const basis of [model.vocalBasis,model.accompanimentBasis]){
    if(!Array.isArray(basis)||basis.length!==bins)fail("DH60_MODEL_BASIS_SHAPE_INVALID");
    for(const row of basis){if(!Array.isArray(row)||row.length!==rank||row.some(v=>!finite(v)||v<0))fail("DH60_MODEL_BASIS_VALUE_INVALID");}
  }
}
function inferActivations(frames,basis,rank,iterations) {
  const bins=basis.length,count=frames.length;
  const H=Array.from({length:rank},()=>new Float64Array(count).fill(.1));
  const WtW=Array.from({length:rank},()=>new Float64Array(rank));
  for(let k=0;k<rank;k++)for(let j=0;j<rank;j++){let sum=0;for(let f=0;f<bins;f++)sum+=basis[f][k]*basis[f][j];WtW[k][j]=sum;}
  const WtV=Array.from({length:rank},()=>new Float64Array(count));
  for(let k=0;k<rank;k++)for(let t=0;t<count;t++){let sum=0;for(let f=0;f<bins;f++)sum+=basis[f][k]*frames[t][f];WtV[k][t]=sum;}
  for(let iteration=0;iteration<iterations;iteration++)for(let k=0;k<rank;k++)for(let t=0;t<count;t++){
    let denominator=EPS;for(let j=0;j<rank;j++)denominator+=WtW[k][j]*H[j][t];
    H[k][t]*=WtV[k][t]/denominator;
  }
  return H;
}
/** Separate a local mono mixture into vocal-like and accompaniment-like candidates. */
export function separateDH60NmfCandidates(mixturePcm,model,options={}) {
  const sampleRate=options.sampleRate,nfft=options.nfft??model?.nfft??512,hopSize=options.hopSize??model?.hopSize??128;
  const iterations=options.iterations??20,sourceAudioSha256=options.sourceAudioSha256;
  validateConfig(sampleRate,nfft,hopSize);validatePcm(mixturePcm);
  if(mixturePcm.length/sampleRate>8)fail("DH60_MIXTURE_LIMIT_8_SECONDS");
  if(!validHash(sourceAudioSha256))fail("DH60_SOURCE_AUDIO_HASH_REQUIRED");
  if(!Number.isInteger(iterations)||iterations<1||iterations>50)fail("DH60_INFERENCE_ITERATIONS_1_TO_50_REQUIRED");
  validateModel(model,sampleRate,nfft,hopSize);
  const spectrum=stft(mixturePcm,nfft,hopSize),rank=model.rank,bins=spectrum.bins;
  if(spectrum.frames.length*bins>500_000)fail("DH60_INFERENCE_FRAME_BUDGET_EXCEEDED");
  const magnitudes=spectrum.frames.map(frame=>frame.mag);
  const combined=model.vocalBasis.map((row,f)=>[...row,...model.accompanimentBasis[f]]);
  const activations=inferActivations(magnitudes,combined,rank*2,iterations);
  const vocalMasks=[],instrumentMasks=[];
  let vocalEnergy=0,mixtureEnergy=0;
  for(let t=0;t<spectrum.frames.length;t++){
    const vm=new Float64Array(bins),im=new Float64Array(bins);
    for(let f=0;f<bins;f++){
      let v=0,a=0;
      for(let k=0;k<rank;k++){v+=model.vocalBasis[f][k]*activations[k][t];a+=model.accompanimentBasis[f][k]*activations[rank+k][t];}
      const total=v+a,mask=total>EPS?v/total:.5;
      vm[f]=mask;im[f]=1-mask;
      vocalEnergy+=(spectrum.frames[t].mag[f]*mask)**2;
      mixtureEnergy+=spectrum.frames[t].mag[f]**2;
    }
    vocalMasks.push(vm);instrumentMasks.push(im);
  }
  const vocalsCandidate=istftMasked(spectrum,vocalMasks,mixturePcm.length,nfft,hopSize,spectrum.window);
  const accompanimentCandidate=istftMasked(spectrum,instrumentMasks,mixturePcm.length,nfft,hopSize,spectrum.window);
  let error=0,inputEnergy=0;
  for(let i=0;i<mixturePcm.length;i++){const delta=vocalsCandidate[i]+accompanimentCandidate[i]-mixturePcm[i];error+=delta*delta;inputEnergy+=mixturePcm[i]*mixturePcm[i];}
  return Object.freeze({
    schema:DH60_RESULT_SCHEMA,
    engine:"AIVAULT_DH60_CPU_SUPERVISED_NMF",
    sourceAudioSha256:sourceAudioSha256.toLowerCase(),
    sampleRate,nfft,hopSize,frameCount:spectrum.frames.length,
    vocalsCandidate,accompanimentCandidate,
    diagnostics:Object.freeze({
      complementaryMaskReconstructionRmse:Number(Math.sqrt(error/mixturePcm.length).toFixed(8)),
      relativeReconstructionRmse:Number(Math.sqrt(error/Math.max(inputEnergy,EPS)).toFixed(8)),
      vocalCandidateSpectralShare:Number((vocalEnergy/Math.max(mixtureEnergy,EPS)).toFixed(6)),
      modelTrainingSampleCount:model.trainingProvenance.length
    }),
    status:"EXPERIMENTAL_VOCAL_CANDIDATE_NOT_BENCHMARKED",
    limitations:Object.freeze([
      "The vocal-like output is a model-conditioned estimate, not verified clean vocals.",
      "Performance depends on rights-approved training stem diversity and recording conditions.",
      "Magnitude masking reuses mixture phase; artifacts and cross-source leakage are expected.",
      "No ASR, lyric recognition, singing transcription, speaker identification or lip-sync rendering.",
      "Real mixed-song evaluation and perceptual listening tests are required before production use."
    ])
  });
}
