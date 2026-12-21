/**
 * DH-51 Native CPU Harmonic-Percussive Source Separation (HPSS) prototype.
 * Median-filter magnitude masks separate horizontal harmonic structures
 * from vertical percussive structures. Neither output is a vocal stem.
 */
export const DH51_SCHEMA="aivault.dh51.hpss.v1";
const finite=Number.isFinite;
const fail=code=>{const e=new TypeError(code);e.code=code;throw e;};
function fft(re,im,inverse=false){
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
function median(values){
 const a=values.slice().sort((x,y)=>x-y),m=a.length>>1;
 return a.length%2?a[m]:(a[m-1]+a[m])*0.5;
}
function validate(pcm,{sampleRate,nfft,hopSize,timeMedian,frequencyMedian,sourceAudioSha256}){
 if(!(pcm instanceof Float32Array||pcm instanceof Float64Array))fail("DH51_MONO_FLOAT_PCM_REQUIRED");
 if(pcm.length<1)fail("DH51_EMPTY_AUDIO");
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>96000)fail("DH51_SAMPLE_RATE_INVALID");
 if(pcm.length/sampleRate>30)fail("DH51_DURATION_LIMIT_30_SECONDS");
 if(!Number.isInteger(nfft)||nfft<256||nfft>4096||(nfft&(nfft-1))!==0)fail("DH51_NFFT_INVALID");
 if(!Number.isInteger(hopSize)||hopSize<1||hopSize>nfft/2)fail("DH51_HOP_INVALID");
 for(const [name,v] of [["timeMedian",timeMedian],["frequencyMedian",frequencyMedian]]){
  if(!Number.isInteger(v)||v<3||v>31||v%2===0)fail("DH51_"+name.toUpperCase()+"_MUST_BE_ODD_3_TO_31");
 }
 if(!/^[a-f0-9]{64}$/i.test(sourceAudioSha256??""))fail("DH51_SOURCE_AUDIO_HASH_REQUIRED");
 for(let i=0;i<pcm.length;i++)if(!finite(pcm[i])||Math.abs(pcm[i])>1)fail("DH51_PCM_SAMPLE_INVALID");
}
function frameMedianTime(mag,frames,bins,t,k,radius){
 const vals=[];
 for(let q=Math.max(0,t-radius);q<=Math.min(frames-1,t+radius);q++)vals.push(mag[q*bins+k]);
 return median(vals);
}
function frameMedianFreq(mag,frames,bins,t,k,radius){
 const vals=[];
 for(let q=Math.max(0,k-radius);q<=Math.min(bins-1,k+radius);q++)vals.push(mag[t*bins+q]);
 return median(vals);
}
/**
 * Input is mono PCM. Returns harmonic/percussive estimates and diagnostics.
 * Options: sampleRate, nfft=1024, hopSize=nfft/4, timeMedian=17,
 * frequencyMedian=17, sourceAudioSha256.
 */
export function separateDH51Hpss(pcm,options={}){
 const {sampleRate,nfft=1024,hopSize=Math.floor((options.nfft??1024)/4),
  timeMedian=17,frequencyMedian=17,sourceAudioSha256}=options;
 validate(pcm,{sampleRate,nfft,hopSize,timeMedian,frequencyMedian,sourceAudioSha256});
 const bins=nfft/2+1,frames=Math.ceil(pcm.length/hopSize);
 if(frames*bins>2_000_000)fail("DH51_ANALYSIS_BUDGET_EXCEEDED");
 const window=Float64Array.from({length:nfft},(_,i)=>Math.sqrt(Math.max(1e-6,0.5-0.5*Math.cos(2*Math.PI*(i+0.5)/nfft))));
 const realFrames=[],imagFrames=[],magnitude=new Float32Array(frames*bins);
 for(let t=0;t<frames;t++){
  const re=new Float64Array(nfft),im=new Float64Array(nfft),start=t*hopSize;
  for(let i=0;i<nfft&&start+i<pcm.length;i++)re[i]=pcm[start+i]*window[i];
  fft(re,im);
  realFrames.push(re);imagFrames.push(im);
  for(let k=0;k<bins;k++)magnitude[t*bins+k]=Math.hypot(re[k],im[k]);
 }
 const hMask=new Float32Array(frames*bins),tRadius=(timeMedian-1)>>1,fRadius=(frequencyMedian-1)>>1;
 let harmonicMaskMean=0,percussiveMaskMean=0;
 for(let t=0;t<frames;t++)for(let k=0;k<bins;k++){
  const idx=t*bins+k,h=frameMedianTime(magnitude,frames,bins,t,k,tRadius),p=frameMedianFreq(magnitude,frames,bins,t,k,fRadius);
  const h2=h*h,p2=p*p,mask=h2+p2>1e-20?h2/(h2+p2):0.5;
  hMask[idx]=mask;harmonicMaskMean+=mask;percussiveMaskMean+=1-mask;
 }
 const harmonic=new Float32Array(pcm.length),percussive=new Float32Array(pcm.length),normalizer=new Float64Array(pcm.length);
 for(let t=0;t<frames;t++){
  const hr=new Float64Array(nfft),hi=new Float64Array(nfft),pr=new Float64Array(nfft),pi=new Float64Array(nfft);
  for(let k=0;k<bins;k++){
   const mask=hMask[t*bins+k],r=realFrames[t][k],im=imagFrames[t][k];
   hr[k]=r*mask;hi[k]=im*mask;pr[k]=r*(1-mask);pi[k]=im*(1-mask);
   if(k>0&&k<nfft/2){hr[nfft-k]=hr[k];hi[nfft-k]=-hi[k];pr[nfft-k]=pr[k];pi[nfft-k]=-pi[k];}
  }
  fft(hr,hi,true);fft(pr,pi,true);
  const start=t*hopSize;
  for(let i=0;i<nfft&&start+i<pcm.length;i++){
   const idx=start+i,w=window[i];harmonic[idx]+=hr[i]*w;percussive[idx]+=pr[i]*w;normalizer[idx]+=w*w;
  }
 }
 let reconstructionError=0,inputEnergy=0,hEnergy=0,pEnergy=0;
 for(let i=0;i<pcm.length;i++){
  const d=normalizer[i]>1e-12?normalizer[i]:1;
  harmonic[i]/=d;percussive[i]/=d;
  const reconstructed=harmonic[i]+percussive[i],err=reconstructed-pcm[i];
  reconstructionError+=err*err;inputEnergy+=pcm[i]*pcm[i];hEnergy+=harmonic[i]*harmonic[i];pEnergy+=percussive[i]*percussive[i];
 }
 const meanH=harmonicMaskMean/(frames*bins),meanP=percussiveMaskMean/(frames*bins);
 return {
  schema:DH51_SCHEMA,engine:"AIVAULT_DH51_CPU_MEDIAN_Hpss",
  sampleRate,nfft,hopSize,frameCount:frames,durationMs:Number((pcm.length/sampleRate*1000).toFixed(3)),
  sourceAudioSha256:sourceAudioSha256.toLowerCase(),
  harmonic,percussive,
  diagnostics:{
   harmonicMaskMean:Number(meanH.toFixed(6)),percussiveMaskMean:Number(meanP.toFixed(6)),
   harmonicEnergyShare:Number((hEnergy/(hEnergy+pEnergy||1)).toFixed(6)),
   percussiveEnergyShare:Number((pEnergy/(hEnergy+pEnergy||1)).toFixed(6)),
   reconstructionRmse:Number(Math.sqrt(reconstructionError/pcm.length).toFixed(9)),
   reconstructionRelativeRmse:Number((Math.sqrt(reconstructionError/Math.max(inputEnergy,1e-20))).toFixed(9))
  },
  interpretation:"HARMONIC_PERCUSSIVE_COMPONENTS_NOT_VOCAL_AND_INSTRUMENTAL_STEMS",
  limitations:[
   "HPSS separates horizontal and vertical spectrogram structures, not semantic sources.",
   "Harmonic output may contain sustained instruments and voiced singing.",
   "Percussive output may contain consonants, drums and transient instruments.",
   "No neural source separation, vocal recognition, ASR or speaker isolation.",
   "Mono input only; stereo-aware separation is not implemented.",
   "Synthetic test signals do not establish quality on real mixed songs."
  ]
 };
}
