/**
 * DH-53 CPU harmonic/percussive source decomposition (HPSS).
 *
 * This is a signal-processing preprocessor, NOT vocal/accompaniment isolation.
 * Harmonic instruments and voices can both enter the harmonic stem; drums and
 * consonant transients can enter the percussive stem.
 */
const finite=Number.isFinite;
const MAX_PCM_SAMPLES=2000000,MAX_STFT_CELLS=1000000;
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
function fft(re,im,inverse=false){
 const n=re.length;
 if((n&(n-1))!==0||im.length!==n)throw new RangeError("DH53_FFT_SIZE_INVALID");
 for(let i=1,j=0;i<n;i++){
  let bit=n>>1;for(;j&bit;bit>>=1)j^=bit;j^=bit;
  if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}
 }
 for(let len=2;len<=n;len<<=1){
  const angle=(inverse?2:-2)*Math.PI/len,wr0=Math.cos(angle),wi0=Math.sin(angle);
  for(let i=0;i<n;i+=len){
   let wr=1,wi=0;
   for(let j=0;j<len/2;j++){
    const u=i+j,v=u+len/2,tr=wr*re[v]-wi*im[v],ti=wr*im[v]+wi*re[v];
    re[v]=re[u]-tr;im[v]=im[u]-ti;re[u]+=tr;im[u]+=ti;
    const next=wr*wr0-wi*wi0;wi=wr*wi0+wi*wr0;wr=next;
   }
  }
 }
 if(inverse)for(let i=0;i<n;i++){re[i]/=n;im[i]/=n;}
}
function median(values){
 const a=[...values].sort((x,y)=>x-y),m=a.length>>1;
 return a.length%2?a[m]:(a[m-1]+a[m])/2;
}
function validate(pcm,options){
 if(!options||typeof options!=="object"||Array.isArray(options))throw new TypeError("DH53_OPTIONS_INVALID");
 if(!(pcm instanceof Float32Array||pcm instanceof Float64Array))throw new TypeError("DH53_MONO_FLOAT_PCM_REQUIRED");
 const sampleRate=options.sampleRate;
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>96000)throw new RangeError("DH53_SAMPLE_RATE_INVALID");
 if(!pcm.length)throw new RangeError("DH53_PCM_EMPTY");
 if(pcm.length>MAX_PCM_SAMPLES)throw new RangeError("DH53_PCM_SAMPLE_LIMIT");

 const nfft=options.nfft??1024,hopSize=options.hopSize??nfft/4;
 if(!Number.isInteger(nfft)||nfft<256||nfft>4096||(nfft&(nfft-1))!==0)throw new RangeError("DH53_NFFT_INVALID");
 if(!Number.isInteger(hopSize)||hopSize<1||hopSize>nfft/2)throw new RangeError("DH53_HOP_SIZE_INVALID");
 const harmonicKernel=options.harmonicKernel??17,percussiveKernel=options.percussiveKernel??17;
 for(const [name,value] of [["harmonicKernel",harmonicKernel],["percussiveKernel",percussiveKernel]])
  if(!Number.isInteger(value)||value<3||value>31||value%2===0)throw new RangeError("DH53_"+name.toUpperCase()+"_INVALID");
 const power=options.maskPower??2;
 if(!finite(power)||power<1||power>4)throw new RangeError("DH53_MASK_POWER_INVALID");
 const maxDurationSec=options.maxDurationSec??120;
 if(!finite(maxDurationSec)||maxDurationSec<=0||maxDurationSec>300||pcm.length/sampleRate>maxDurationSec)
  throw new RangeError("DH53_AUDIO_DURATION_LIMIT");
 const frameCount=Math.floor(pcm.length/hopSize)+1;
 if(frameCount>30000)throw new RangeError("DH53_FRAME_COUNT_LIMIT");
 if(frameCount*(nfft/2+1)>MAX_STFT_CELLS)throw new RangeError("DH53_STFT_CELL_LIMIT");
 for(let i=0;i<pcm.length;i++)if(!finite(pcm[i])||Math.abs(pcm[i])>1.000001)throw new RangeError("DH53_PCM_SAMPLE_INVALID");
 return {sampleRate,nfft,hopSize,harmonicKernel,percussiveKernel,power,frameCount};
}
function overlapAdd(spectra,mask,nfft,hopSize,window,paddedLength){
 const output=new Float64Array(paddedLength),weight=new Float64Array(paddedLength);
 for(let frameIndex=0;frameIndex<spectra.length;frameIndex++){
  const {re,im}=spectra[frameIndex],real=new Float64Array(nfft),imag=new Float64Array(nfft);
  for(let k=0;k<=nfft/2;k++){
   const gain=mask(frameIndex,k),r=re[k]*gain,i=im[k]*gain;
   real[k]=r;imag[k]=i;
   if(k>0&&k<nfft/2){real[nfft-k]=r;imag[nfft-k]=-i;}
  }
  fft(real,imag,true);
  const start=frameIndex*hopSize;
  for(let i=0;i<nfft;i++){const w=window[i],index=start+i;output[index]+=real[i]*w;weight[index]+=w*w;}
 }
 for(let i=0;i<output.length;i++)if(weight[i]>1e-10)output[i]/=weight[i];
 return output;
}
export function separateHarmonicPercussiveCpu(pcm,options={}){
 const cfg=validate(pcm,options),{sampleRate,nfft,hopSize,harmonicKernel,percussiveKernel,power,frameCount}=cfg;
 const pad=nfft/2,paddedLength=pcm.length+2*pad,padded=new Float64Array(paddedLength);
 padded.set(pcm,pad);
 const window=Float64Array.from({length:nfft},(_,i)=>.5-.5*Math.cos(2*Math.PI*i/(nfft-1)));
 const spectra=[],magnitudes=[];
 for(let frameIndex=0;frameIndex<frameCount;frameIndex++){
  const start=frameIndex*hopSize,re=new Float64Array(nfft),im=new Float64Array(nfft);
  for(let i=0;i<nfft;i++)re[i]=padded[start+i]*window[i];
  fft(re,im,false);
  const storedRe=Float32Array.from(re),storedIm=Float32Array.from(im),mag=new Float32Array(nfft/2+1);
  for(let k=0;k<mag.length;k++)mag[k]=Math.hypot(re[k],im[k]);
  spectra.push({re:storedRe,im:storedIm});magnitudes.push(mag);
 }
 const bins=nfft/2+1,hRadius=(harmonicKernel-1)>>1,pRadius=(percussiveKernel-1)>>1;
 const harmonicStrength=Array.from({length:frameCount},()=>new Float32Array(bins));
 const percussiveStrength=Array.from({length:frameCount},()=>new Float32Array(bins));
 for(let t=0;t<frameCount;t++){
  const hStart=Math.max(0,t-hRadius),hEnd=Math.min(frameCount-1,t+hRadius);
  for(let k=0;k<bins;k++){
   const values=[];for(let q=hStart;q<=hEnd;q++)values.push(magnitudes[q][k]);
   harmonicStrength[t][k]=median(values);
  }
  for(let k=0;k<bins;k++){
   const pStart=Math.max(0,k-pRadius),pEnd=Math.min(bins-1,k+pRadius),values=[];
   for(let q=pStart;q<=pEnd;q++)values.push(magnitudes[t][q]);
   percussiveStrength[t][k]=median(values);
  }
 }
 const harmonicMask=Array.from({length:frameCount},()=>new Float32Array(bins));
 let harmonicEnergy=0,percussiveEnergy=0,originalEnergy=0;
 for(let t=0;t<frameCount;t++)for(let k=0;k<bins;k++){
  const h=harmonicStrength[t][k]**power,p=percussiveStrength[t][k]**power;
  const mask=h/(h+p+1e-12);harmonicMask[t][k]=mask;
  const mag=magnitudes[t][k];originalEnergy+=mag*mag;
  harmonicEnergy+=(mag*mask)**2;percussiveEnergy+=(mag*(1-mask))**2;
 }
 const harmonicPadded=overlapAdd(spectra,(t,k)=>harmonicMask[t][k],nfft,hopSize,window,paddedLength);
 const percussivePadded=overlapAdd(spectra,(t,k)=>1-harmonicMask[t][k],nfft,hopSize,window,paddedLength);
 const harmonic=new Float32Array(pcm.length),percussive=new Float32Array(pcm.length);
 let residualEnergy=0,inputEnergy=0;
 for(let i=0;i<pcm.length;i++){
  const h=harmonicPadded[i+pad],p=percussivePadded[i+pad];
  harmonic[i]=h;percussive[i]=p;
  const residual=pcm[i]-h-p;residualEnergy+=residual*residual;inputEnergy+=pcm[i]*pcm[i];
 }
 return {
  schemaVersion:"1.0.0",method:"CPU_STFT_HARMONIC_PERCUSSIVE_MEDIAN_MASK",
  sampleRate,durationMs:Number((pcm.length/sampleRate*1000).toFixed(3)),frameCount,nfft,hopSize,
  harmonic,percussive,
  diagnostics:{
   inputRms:Number(Math.sqrt(inputEnergy/pcm.length).toFixed(7)),
   reconstructionResidualRms:Number(Math.sqrt(residualEnergy/pcm.length).toFixed(7)),
   harmonicSpectralEnergyRatio:Number((harmonicEnergy/Math.max(originalEnergy,1e-12)).toFixed(5)),
   percussiveSpectralEnergyRatio:Number((percussiveEnergy/Math.max(originalEnergy,1e-12)).toFixed(5))
  },
  modelInference:false,acceptedAutomatically:false,
  limitations:[
   "HPSS separates time-persistent spectral components from frequency-local transients; it does not isolate vocals.",
   "Sustained instruments may remain in the harmonic stem and consonant attacks may enter the percussive stem.",
   "Mono input loses stereo spatial cues; no stereo center extraction or phase-aware vocal isolation is performed.",
   "This batch implementation is CPU and memory bounded; long-form streaming/chunk processing is not included."
  ]
 };
}
