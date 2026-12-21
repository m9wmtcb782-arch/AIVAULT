/**
 * DH-42 CPU spectrum and acoustic feature core.
 * Deterministic STFT, triangular Mel filterbank, spectral centroid/flux,
 * and normalized-autocorrelation F0 estimates. No trained model inference.
 */
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const finite=x=>Number.isFinite(x);
const hzToMel=hz=>2595*Math.log10(1+hz/700);
const melToHz=mel=>700*(10**(mel/2595)-1);
function fftReal(input){
 const n=input.length;if((n&(n-1))!==0)throw new RangeError("FFT_SIZE_MUST_BE_POWER_OF_TWO");
 const re=Float64Array.from(input),im=new Float64Array(n);
 for(let i=1,j=0;i<n;i++){let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]]}}
 for(let len=2;len<=n;len<<=1){const a=-2*Math.PI/len,wr0=Math.cos(a),wi0=Math.sin(a);
  for(let i=0;i<n;i+=len){let wr=1,wi=0;for(let j=0;j<len/2;j++){const u=i+j,v=u+len/2,tr=wr*re[v]-wi*im[v],ti=wr*im[v]+wi*re[v];re[v]=re[u]-tr;im[v]=im[u]-ti;re[u]+=tr;im[u]+=ti;const nw=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=nw}}
 }
 return {re,im};
}
function makeMelBank(sr,nfft,count,minHz,maxHz){
 const low=hzToMel(minHz),high=hzToMel(maxHz),points=Array.from({length:count+2},(_,i)=>melToHz(low+(high-low)*i/(count+1))),bank=[];
 for(let m=0;m<count;m++){const left=points[m],center=points[m+1],right=points[m+2],weights=new Float64Array(nfft/2+1);
  for(let k=0;k<weights.length;k++){const hz=k*sr/nfft;weights[k]=hz<left||hz>right?0:hz<=center?(hz-left)/Math.max(center-left,1e-12):(right-hz)/Math.max(right-center,1e-12)}
  bank.push(weights)
 }return bank;
}
function estimateF0(frame,sr,minHz,maxHz){
 // Reduce high-rate PCM to at most 12 kHz using block averaging before autocorrelation.
 // This keeps the F0 search practical on CPU while retaining the configured pitch band.
 const factor=Math.max(1,Math.ceil(sr/12000));
 if(factor>1){
  const reduced=new Float64Array(Math.floor(frame.length/factor));
  for(let i=0;i<reduced.length;i++){let sum=0;for(let j=0;j<factor;j++)sum+=frame[i*factor+j];reduced[i]=sum/factor}
  frame=reduced;sr=sr/factor;
 }
 const minLag=Math.max(2,Math.floor(sr/maxHz)),maxLag=Math.min(frame.length-2,Math.ceil(sr/minHz));
 if(maxLag<=minLag)return {hz:null,confidence:0,voiced:false};
 let energy=0;for(const x of frame)energy+=x*x;if(energy/frame.length<1e-7)return {hz:null,confidence:0,voiced:false};
 const corrAt=lag=>{let c=0,a=0,b=0;for(let i=0;i<frame.length-lag;i++){const x=frame[i],y=frame[i+lag];c+=x*y;a+=x*x;b+=y*y}return c/Math.sqrt(Math.max(a*b,1e-20))};
 let bestLag=0,best=-1;for(let lag=minLag;lag<=maxLag;lag++){const score=corrAt(lag);if(score>best){best=score;bestLag=lag}}
 if(best<.55||!bestLag)return {hz:null,confidence:Number(clamp(best,0,1).toFixed(4)),voiced:false};
 const left=bestLag>minLag?corrAt(bestLag-1):best,right=bestLag<maxLag?corrAt(bestLag+1):best,denom=left-2*best+right;
 const offset=Math.abs(denom)>1e-9?clamp(.5*(left-right)/denom,-.5,.5):0;
 return {hz:Number((sr/(bestLag+offset)).toFixed(2)),confidence:Number(clamp(best,0,1).toFixed(4)),voiced:true};
}
export function analyzeSpectrum(pcm,{sampleRate,frameMs=25,hopMs=10,nfft,melBins=40,minF0Hz=65,maxF0Hz=500,minMelHz=40,maxMelHz}={}){
 if(!(pcm instanceof Float32Array||pcm instanceof Float64Array))throw new TypeError("PCM_FLOAT_ARRAY_REQUIRED");
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)throw new RangeError("SAMPLE_RATE_INVALID");
 if(!finite(frameMs)||frameMs<10||frameMs>100)throw new RangeError("FRAME_MS_INVALID");
 if(!finite(hopMs)||hopMs<=0||hopMs>frameMs)throw new RangeError("HOP_MS_INVALID");
 if(!Number.isInteger(melBins)||melBins<8||melBins>128)throw new RangeError("MEL_BINS_INVALID");
 const frameSize=Math.round(sampleRate*frameMs/1000),hopSize=Math.round(sampleRate*hopMs/1000);
 if(nfft==null){nfft=1024;while(nfft<frameSize)nfft*=2}
 if(!Number.isInteger(nfft)||nfft<256||nfft>32768||(nfft&(nfft-1))!==0)throw new RangeError("NFFT_INVALID");
 if(frameSize>nfft)throw new RangeError("NFFT_TOO_SMALL_FOR_FRAME");
 if(!finite(minF0Hz)||!finite(maxF0Hz)||minF0Hz<=0||maxF0Hz<=minF0Hz||maxF0Hz>=sampleRate/2)throw new RangeError("F0_RANGE_INVALID");
 const upper=maxMelHz??sampleRate/2;if(!finite(minMelHz)||!finite(upper)||minMelHz<0||upper<=minMelHz||upper>sampleRate/2)throw new RangeError("MEL_RANGE_INVALID");
 const bank=makeMelBank(sampleRate,nfft,melBins,minMelHz,upper),window=Float64Array.from({length:frameSize},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/Math.max(1,frameSize-1)));
 const frames=[];let previous=null;
 for(let start=0;start+frameSize<=pcm.length;start+=hopSize){
  const frame=new Float64Array(nfft);let rmsSum=0;
  for(let i=0;i<frameSize;i++){const v=finite(pcm[start+i])?clamp(pcm[start+i],-1,1):0;rmsSum+=v*v;frame[i]=v*window[i]}
  const {re,im}=fftReal(frame),mag=new Float64Array(nfft/2+1);let magSum=0,weighted=0,flux=0;
  for(let k=0;k<mag.length;k++){const m=Math.hypot(re[k],im[k]);mag[k]=m;magSum+=m;weighted+=m*k*sampleRate/nfft;if(previous)flux+=Math.max(0,m-previous[k])**2}
  const mel=bank.map(weights=>{let sum=0;for(let k=0;k<weights.length;k++)sum+=mag[k]*weights[k];return Number(Math.log1p(sum).toFixed(6))});
  const f0=estimateF0(frame.slice(0,frameSize),sampleRate,minF0Hz,maxF0Hz);
  frames.push({startMs:Number((start/sampleRate*1000).toFixed(3)),centerMs:Number(((start+frameSize/2)/sampleRate*1000).toFixed(3)),rms:Number(Math.sqrt(rmsSum/frameSize).toFixed(6)),spectralCentroidHz:magSum?Number((weighted/magSum).toFixed(2)):0,spectralFlux:Number((Math.sqrt(flux)/Math.max(magSum,1e-12)).toFixed(6)),mel,f0Hz:f0.hz,f0Confidence:f0.confidence,voiced:f0.voiced});
  previous=mag;
 }
 return {schemaVersion:"1.0.0",method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate,frameMs,hopMs,frameSize,hopSize,nfft,melBins,durationMs:Number((pcm.length/sampleRate*1000).toFixed(3)),frequencyResolutionHz:sampleRate/nfft,frames,modelInference:false,limitations:["F0 autocorrelation may produce octave errors or track accompaniment.","Mel features are signal descriptors, not phoneme probabilities.","No ASR, lyric recognition, source separation, or speech-versus-singing classifier."]};
}