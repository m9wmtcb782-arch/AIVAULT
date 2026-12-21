/**
 * DH-50 — AIVAULT native CPU stereo-field decomposition.
 * Exact Mid/Side transform; NOT vocal source separation.
 * For L/R input: Mid=(L+R)/2, Side=(L-R)/2; L=Mid+Side, R=Mid-Side.
 */
export const DH50_SCHEMA = "aivault.dh50.stereo-field.v1";
const finite = Number.isFinite;
const fail = code => { const error = new TypeError(code); error.code = code; throw error; };

function validateStereo(left,right,sampleRate) {
  if (!(left instanceof Float32Array || left instanceof Float64Array) ||
      !(right instanceof Float32Array || right instanceof Float64Array)) fail("DH50_STEREO_FLOAT_ARRAYS_REQUIRED");
  if (left.length !== right.length || left.length < 1) fail("DH50_CHANNEL_LENGTH_MISMATCH");
  if (!Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000) fail("DH50_SAMPLE_RATE_INVALID");
  if (left.length / sampleRate > 300) fail("DH50_DURATION_LIMIT_EXCEEDED");
  for (let i=0;i<left.length;i++) {
    if (!finite(left[i]) || !finite(right[i]) || Math.abs(left[i]) > 1 || Math.abs(right[i]) > 1) {
      fail("DH50_PCM_SAMPLE_INVALID");
    }
  }
}

function rmsOf(data,start,end) {
  let sum=0;
  for(let i=start;i<end;i++)sum+=data[i]*data[i];
  return Math.sqrt(sum/Math.max(1,end-start));
}
function correlation(left,right,start,end) {
  let xy=0,xx=0,yy=0;
  for(let i=start;i<end;i++){const x=left[i],y=right[i];xy+=x*y;xx+=x*x;yy+=y*y;}
  return xx>0&&yy>0?xy/Math.sqrt(xx*yy):0;
}

/** Decompose stereo PCM into Mid (center) and Side (difference) components. */
export function decomposeDH50Stereo(left,right,{sampleRate,frameMs=100,hopMs=100,sourceAudioSha256}={}) {
  validateStereo(left,right,sampleRate);
  if(!finite(frameMs)||frameMs<20||frameMs>1000||!finite(hopMs)||hopMs<=0||hopMs>frameMs) {
    fail("DH50_FRAME_CONFIG_INVALID");
  }
  if(!/^[a-f0-9]{64}$/i.test(sourceAudioSha256??""))fail("DH50_SOURCE_AUDIO_HASH_REQUIRED");
  const mid=new Float32Array(left.length),side=new Float32Array(left.length);
  for(let i=0;i<left.length;i++){
    mid[i]=(left[i]+right[i])*0.5;
    side[i]=(left[i]-right[i])*0.5;
  }
  const frameSize=Math.max(1,Math.round(sampleRate*frameMs/1000));
  const hopSize=Math.max(1,Math.round(sampleRate*hopMs/1000));
  const frames=[];
  for(let start=0;start<left.length;start+=hopSize){
    const end=Math.min(left.length,start+frameSize);
    const midRms=rmsOf(mid,start,end),sideRms=rmsOf(side,start,end);
    const leftRms=rmsOf(left,start,end),rightRms=rmsOf(right,start,end);
    const total=midRms+sideRms;
    frames.push({
      startMs:Number((start/sampleRate*1000).toFixed(3)),
      endMs:Number((end/sampleRate*1000).toFixed(3)),
      midRms:Number(midRms.toFixed(7)),
      sideRms:Number(sideRms.toFixed(7)),
      midToSideRatio:sideRms>1e-12?Number((midRms/sideRms).toFixed(5)):null,
      centerEnergyShare:Number((midRms*midRms/(midRms*midRms+sideRms*sideRms+1e-20)).toFixed(5)),
      leftRightCorrelation:Number(correlation(left,right,start,end).toFixed(5)),
      leftRms:Number(leftRms.toFixed(7)),
      rightRms:Number(rightRms.toFixed(7)),
      centerDominant:midRms>sideRms*1.25,
      sideDominant:sideRms>midRms*1.25
    });
  }
  const midEnergy=mid.reduce((sum,x)=>sum+x*x,0);
  const sideEnergy=side.reduce((sum,x)=>sum+x*x,0);
  const totalEnergy=midEnergy+sideEnergy;
  const meanCorrelation=frames.reduce((sum,x)=>sum+x.leftRightCorrelation,0)/frames.length;
  return {
    schema:DH50_SCHEMA,engine:"AIVAULT_DH50_NATIVE_CPU_MID_SIDE",
    sampleRate,durationMs:Number((left.length/sampleRate*1000).toFixed(3)),
    frameMs,hopMs,sourceAudioSha256:sourceAudioSha256.toLowerCase(),
    centerMid:mid,sideDifference:side,
    diagnostics:{
      frameCount:frames.length,
      midEnergyShare:Number((midEnergy/(totalEnergy||1)).toFixed(6)),
      sideEnergyShare:Number((sideEnergy/(totalEnergy||1)).toFixed(6)),
      meanLeftRightCorrelation:Number(meanCorrelation.toFixed(6)),
      centerDominantFrameRatio:Number((frames.filter(x=>x.centerDominant).length/frames.length).toFixed(5)),
      sideDominantFrameRatio:Number((frames.filter(x=>x.sideDominant).length/frames.length).toFixed(5))
    },
    frames,
    interpretation:"MID_SIDE_STEREO_COMPONENTS_ONLY_NOT_VOCAL_STEMS",
    limitations:[
      "CENTER_MID_CONTAINS_ALL_CENTER_PANNED_SOURCES_NOT_ONLY_VOCALS",
      "SIDE_DIFFERENCE_CONTAINS_STEREO_SPATIAL_DIFFERENCES_NOT_ONLY_ACCOMPANIMENT",
      "MONO_AUDIO_HAS_NO_STEREO_SPATIAL_INFORMATION_AND_CANNOT_BE_DEMIXED_BY_THIS_METHOD",
      "NO_NMF_NO_HARMONIC_PERcussIVE_SEPARATION_NO_DEEP_SOURCE_SEPARATION",
      "REAL_MIX_VALIDATION_REQUIRED"
    ]
  };
}

/** Rebuild left/right PCM from the exact Mid/Side components. */
export function reconstructDH50Stereo(mid,side) {
  if (!(mid instanceof Float32Array || mid instanceof Float64Array) ||
      !(side instanceof Float32Array || side instanceof Float64Array)) fail("DH50_COMPONENT_FLOAT_ARRAYS_REQUIRED");
  if(mid.length!==side.length||mid.length<1)fail("DH50_COMPONENT_LENGTH_MISMATCH");
  const left=new Float32Array(mid.length),right=new Float32Array(mid.length);
  for(let i=0;i<mid.length;i++){
    if(!finite(mid[i])||!finite(side[i]))fail("DH50_COMPONENT_SAMPLE_INVALID");
    left[i]=mid[i]+side[i];right[i]=mid[i]-side[i];
  }
  return {left,right};
}
