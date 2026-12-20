import { loadPinnedOrtCpuRuntime } from './onnxruntime-web-loader.mjs';
import { MANDARIN_CHARSiu_PHONE_LABELS } from './mandarin-phone-vocabulary.mjs';

const fail=message=>{throw new TypeError(message);};
const MAX_MODEL_BYTES=50*1024*1024, MAX_AUDIO_SECONDS=300, SAMPLE_RATE=16000;
const PINNED_TINY_MODEL_SHA256='9576125f4d11af4239185502b695ed09629b7825b0115dfe1f2dcf222194c35d';
function checkAbort(signal){if(signal?.aborted){const e=new Error('模型操作已取消');e.name='AbortError';throw e;}}
function asBytes(v){if(v instanceof Uint8Array)return v;if(v instanceof ArrayBuffer)return new Uint8Array(v);fail('模型 bytes 必須是 Uint8Array 或 ArrayBuffer');}

/**
 * Mandarin Charsiu-style frame-classification manifest.
 * Pin artifactUrl to an immutable 40-hex revision; supply the independently
 * verified artifact SHA-256 and the exact ordered phone vocabulary.
 */
export function validateMandarinWaveformManifest(m){
 if(m?.schema!=='aivault-waveform-phoneme-model-v1')fail('模型 manifest schema 不相容');
 if(m.modelId!=='charsiu-zh-w2v2-tiny-fc-10ms')fail('DH-25 目前只接受指定的 Mandarin tiny 候選模型 ID');
 if(typeof m.version!=='string'||!m.version.trim())fail('模型版本必須明確提供');
 if(typeof m.artifactUrl!=='string')fail('artifactUrl 必須提供');
 let url;try{url=new URL(m.artifactUrl);}catch{fail('artifactUrl 格式錯誤');}
 if(url.protocol!=='https:'||!/^\/[^/]+\/[^/]+\/resolve\/[a-f0-9]{40}\//i.test(url.pathname))fail('artifactUrl 必須使用 Hugging Face 不可變 40 位 revision URL');
 if(!/^[a-f0-9]{64}$/i.test(m.artifactSha256??''))fail('必須提供已核實的模型 SHA-256');
 if(!Number.isInteger(m.maxBytes)||m.maxBytes<1||m.maxBytes>MAX_MODEL_BYTES)fail('模型大小上限不得超過 50 MB');
 if(m.inputName!=='input_values'||m.outputName!=='logits')fail('模型節點名稱必須符合 Charsiu waveform graph');
 if(!Array.isArray(m.labels)||m.labels.length<2||m.labels.length>512||m.labels.some(x=>typeof x!=='string'||!x.trim())||new Set(m.labels).size!==m.labels.length)fail('labels 必須是有序且不重複的 2–512 個音素');
 if(m.sampleRate!==SAMPLE_RATE||m.frameResolutionSeconds!==0.01)fail('模型規格必須是 16 kHz、10 ms frame resolution');
 return Object.freeze({...m,labels:Object.freeze([...m.labels])});
}


/** Return the pinned public candidate manifest once its real SHA-256 is verified. */
export function createMandarinTinyCandidateManifest(artifactSha256=PINNED_TINY_MODEL_SHA256){
 if(!/^[a-f0-9]{64}$/i.test(artifactSha256??''))fail('必須提供有效的模型 SHA-256');
 if(artifactSha256.toLowerCase()!==PINNED_TINY_MODEL_SHA256)fail('模型 SHA-256 與固定版本指紋不符');
 return validateMandarinWaveformManifest({
  schema:'aivault-waveform-phoneme-model-v1',
  modelId:'charsiu-zh-w2v2-tiny-fc-10ms',
  version:'032b596a7a1928ff7284c90d41e8d11d2caeaeea',
  artifactUrl:'https://huggingface.co/mnaoizyyy/charsiu-js-models/resolve/032b596a7a1928ff7284c90d41e8d11d2caeaeea/zh_w2v2_tiny_fc_10ms/model_quantized.onnx',
  artifactSha256,
  maxBytes:50*1024*1024,
  inputName:'input_values',
  outputName:'logits',
  sampleRate:16000,
  frameResolutionSeconds:0.01,
  labels:MANDARIN_CHARSiu_PHONE_LABELS
 });
}

export async function downloadMandarinWaveformModel(manifestInput,options={}){
 const manifest=validateMandarinWaveformManifest(manifestInput);
 const fetcher=options.fetchImpl??globalThis.fetch;
 if(typeof fetcher!=='function')fail('fetch 不可用');
 checkAbort(options.signal);
 const response=await fetcher(manifest.artifactUrl,{method:'GET',credentials:'omit',signal:options.signal});
 if(!response?.ok)throw new Error('模型下載失敗 HTTP '+(response?.status??'unknown'));
 const size=Number(response.headers?.get?.('content-length')??0);
 if(size>manifest.maxBytes)fail('模型 Content-Length 超出限制');
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.length<1||bytes.length>manifest.maxBytes)fail('模型實際大小超出限制');
 const digest=await (options.digest??(async b=>{
  const subtle=globalThis.crypto?.subtle;if(!subtle)fail('Web Crypto SHA-256 不可用');
  const h=await subtle.digest('SHA-256',b);return [...new Uint8Array(h)].map(x=>x.toString(16).padStart(2,'0')).join('');
 }))(bytes);
 if(digest.toLowerCase()!==manifest.artifactSha256.toLowerCase())fail('模型 SHA-256 不相符');
 checkAbort(options.signal);
 return Object.freeze({bytes,sha256:digest.toLowerCase(),byteLength:bytes.length,manifest});
}


/** Convert Charsiu's phone->id JSON vocabulary to the exact model output order. */
export function labelsFromPhoneVocabulary(vocabulary){
 if(!vocabulary||typeof vocabulary!=='object'||Array.isArray(vocabulary))fail('phone vocabulary 必須是 phone-to-id 物件');
 const entries=Object.entries(vocabulary);
 if(entries.length<2||entries.length>512)fail('phone vocabulary 數量必須介於 2 至 512');
 const labels=new Array(entries.length);
 for(const [phone,id] of entries){
  if(typeof phone!=='string'||!phone.trim()||!Number.isInteger(id)||id<0||id>=entries.length||labels[id]!==undefined)fail('phone vocabulary ID 必須唯一且連續，從 0 開始');
  labels[id]=phone;
 }
 if(labels.some(x=>typeof x!=='string'))fail('phone vocabulary ID 不連續');
 return Object.freeze(labels);
}

function normalizeWaveform(pcm){
 if(!(pcm instanceof Float32Array)&&!(pcm instanceof Float64Array))fail('waveform 必須是 Float32Array 或 Float64Array');
 if(pcm.length<160||pcm.length>SAMPLE_RATE*MAX_AUDIO_SECONDS)fail('音訊長度必須介於 10 ms 至 300 秒');
 let mean=0;
 for(let i=0;i<pcm.length;i++){const v=pcm[i];if(!Number.isFinite(v)||v< -1.0001||v>1.0001)fail('PCM 必須是有限且介於 -1 至 1 的數值');mean+=v;}
 mean/=pcm.length;
 let variance=0;for(let i=0;i<pcm.length;i++){const d=pcm[i]-mean;variance+=d*d;}
 const std=Math.sqrt(variance/pcm.length+1e-7);
 const out=new Float32Array(pcm.length);
 for(let i=0;i<pcm.length;i++)out[i]=(pcm[i]-mean)/std;
 return out;
}
function frameSoftmaxArgmax(logits,offset,count){
 let max=-Infinity,best=0;
 for(let i=0;i<count;i++){const v=logits[offset+i];if(!Number.isFinite(v))fail('模型 logits 含非有限值');if(v>max){max=v;best=i;}}
 let sum=0;for(let i=0;i<count;i++)sum+=Math.exp(logits[offset+i]-max);
 return {index:best,confidence:Math.exp(logits[offset+best]-max)/sum};
}

/** Load the Mandarin waveform classifier and return timestamped framewise phones. */
export async function createMandarinWaveformPhonemeModel(options={}){
 const manifest=validateMandarinWaveformManifest(options.manifest);
 const ort=options.ort??await loadPinnedOrtCpuRuntime({importRuntime:options.importRuntime});
 if(!ort?.InferenceSession?.create||typeof ort.Tensor!=='function')fail('ONNX Runtime Web API 不相容');
 const artifact=options.verifiedModel??await downloadMandarinWaveformModel(manifest,options);
 if(!artifact?.bytes||artifact.sha256?.toLowerCase()!==manifest.artifactSha256.toLowerCase())fail('必須提供 SHA-256 已驗證的模型檔案');
 const session=await ort.InferenceSession.create(asBytes(artifact.bytes),{executionProviders:['wasm'],graphOptimizationLevel:'all'});
 const inputMeta=session.inputMetadata?.find(x=>x.name===manifest.inputName);
 const outputMeta=session.outputMetadata?.find(x=>x.name===manifest.outputName);
 if(!session.inputNames?.includes(manifest.inputName)||!session.outputNames?.includes(manifest.outputName)||
    (inputMeta&&(inputMeta.type!=='float32'||inputMeta.shape?.length!==2))||
    (outputMeta&&(outputMeta.type!=='float32'||outputMeta.shape?.length!==3))){
  await session.release?.();fail('ONNX graph metadata 不符合 waveform [batch,samples] → logits [batch,frames,phones] 規格');
 }
 let released=false;
 return Object.freeze({
  metadata:Object.freeze({modelId:manifest.modelId,version:manifest.version,task:'mandarin-framewise-phoneme-classification',sha256:artifact.sha256,executionProvider:'wasm',sampleRate:SAMPLE_RATE,frameResolutionSeconds:0.01,license:'MIT_CANDIDATE_REQUIRES_ATTRIBUTION'}),
  async infer(pcm){
   if(released)fail('模型 session 已釋放');
   const waveform=normalizeWaveform(pcm);
   const input=new ort.Tensor('float32',waveform,[1,waveform.length]);
   const outputs=await session.run({[manifest.inputName]:input});
   const logits=outputs?.[manifest.outputName];
   if(!logits||!(logits.data instanceof Float32Array)||!Array.isArray(logits.dims)||logits.dims.length!==3||logits.dims[0]!==1||logits.dims[1]<1||logits.dims[2]!==manifest.labels.length||logits.data.length!==logits.dims[1]*logits.dims[2])fail('模型輸出維度必須是 [1, frames, labels]');
   const frames=logits.dims[1],labels=manifest.labels.length,phones=[];
   let active=null;
   for(let f=0;f<frames;f++){
    const p=frameSoftmaxArgmax(logits.data,f*labels,labels),symbol=manifest.labels[p.index];
    if(active&&active.symbol===symbol){active.endFrame=f+1;active.confidenceSum+=p.confidence;active.frames++;}
    else{
     if(active)phones.push(Object.freeze({symbol:active.symbol,start:active.startFrame*manifest.frameResolutionSeconds,end:active.endFrame*manifest.frameResolutionSeconds,confidence:active.confidenceSum/active.frames,frameCount:active.frames}));
     active={symbol,startFrame:f,endFrame:f+1,confidenceSum:p.confidence,frames:1};
    }
   }
   if(active)phones.push(Object.freeze({symbol:active.symbol,start:active.startFrame*manifest.frameResolutionSeconds,end:active.endFrame*manifest.frameResolutionSeconds,confidence:active.confidenceSum/active.frames,frameCount:active.frames}));
   return Object.freeze({version:'aivault-waveform-phoneme-result-v1',sampleRate:SAMPLE_RATE,frameResolutionSeconds:manifest.frameResolutionSeconds,frameCount:frames,vocabSize:labels,frameLogits:new Float32Array(logits.data),phones:Object.freeze(phones),model:this.metadata,recognitionMode:'FRAMEWISE_PHONEME_CLASSIFICATION',limitations:Object.freeze(['NO_TRANSCRIPT_FORCED_ALIGNMENT','FRAMEWISE_ARGMAX_IS_NOT_LANGUAGE_MODEL_DECODING','MODEL_MUST_BE_VALIDATED_ON_TARGET_ACCENTS_AND_NOISY_AUDIO','NOT_VALIDATED_FOR_SINGING'])});
  },
  async release(){if(!released){released=true;await session.release?.();}}
 });
}
