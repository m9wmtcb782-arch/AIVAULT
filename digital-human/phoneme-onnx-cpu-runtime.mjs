import { classifyLogMelFrames } from './logmel-phoneme-runtime.mjs';
import { loadPinnedOrtCpuRuntime } from './onnxruntime-web-loader.mjs';

const fail=message=>{throw new TypeError(message);};
const MAX_MODEL_BYTES=80*1024*1024;
function bytesOf(value){
 if(value instanceof ArrayBuffer)return new Uint8Array(value);
 if(value instanceof Uint8Array)return value;
 fail('模型 bytes 必須是 ArrayBuffer 或 Uint8Array');
}
function assertAbort(signal){if(signal?.aborted){const e=new Error('音素模型載入已取消');e.name='AbortError';throw e;}}
export async function sha256Hex(bytes,subtle=globalThis.crypto?.subtle){
 if(!subtle||typeof subtle.digest!=='function')fail('目前環境不支援 Web Crypto SHA-256');
 const digest=await subtle.digest('SHA-256',bytesOf(bytes));
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}

/** Validate an explicitly versioned model manifest. No default model or hash is fabricated. */
export function validatePhonemeModelManifest(manifest){
 if(manifest?.schema!=='aivault-phoneme-model-v1')fail('模型 manifest schema 不相容');
 if(typeof manifest.modelId!=='string'||!manifest.modelId.trim()||manifest.modelId.length>120)fail('modelId 無效');
 if(typeof manifest.version!=='string'||!manifest.version.trim()||manifest.version.length>64)fail('模型版本無效');
 if(typeof manifest.artifactUrl!=='string')fail('artifactUrl 必須是 HTTPS URL');
 let url;try{url=new URL(manifest.artifactUrl);}catch{fail('artifactUrl 格式錯誤');}
 if(url.protocol!=='https:')fail('模型下載只允許 HTTPS');
 if(!/^[a-f0-9]{64}$/i.test(manifest.artifactSha256??''))fail('必須提供模型檔案 SHA-256');
 if(!Number.isInteger(manifest.maxBytes)||manifest.maxBytes<1||manifest.maxBytes>MAX_MODEL_BYTES)fail('maxBytes 必須介於 1 byte 至 80 MB');
 if(typeof manifest.inputName!=='string'||!manifest.inputName.trim()||typeof manifest.outputName!=='string'||!manifest.outputName.trim())fail('ONNX inputName/outputName 必須明確提供');
 if(!Number.isInteger(manifest.nMels)||manifest.nMels<20||manifest.nMels>80)fail('nMels 必須介於 20 至 80');
 if(!Array.isArray(manifest.labels)||manifest.labels.length<2||manifest.labels.length>512||manifest.labels.some(x=>typeof x!=='string'||!x.trim())||new Set(manifest.labels).size!==manifest.labels.length)fail('labels 必須是 2 至 512 個不重複標籤');
 if(typeof manifest.task!=='string'||!['mandarin-phoneme','english-phoneme','singing-phoneme','custom'].includes(manifest.task))fail('task 必須明確標示模型任務');
 return Object.freeze({...manifest,labels:Object.freeze([...manifest.labels])});
}

export async function downloadVerifiedPhonemeModel(manifestInput,options={}){
 const manifest=validatePhonemeModelManifest(manifestInput);
 const fetchImpl=options.fetchImpl??globalThis.fetch;
 if(typeof fetchImpl!=='function')fail('目前環境不支援 fetch');
 assertAbort(options.signal);
 const response=await fetchImpl(manifest.artifactUrl,{method:'GET',signal:options.signal,credentials:'omit'});
 if(!response?.ok)throw new Error('音素模型下載失敗：HTTP '+(response?.status??'unknown'));
 const headerSize=Number(response.headers?.get?.('content-length')??0);
 if(headerSize>manifest.maxBytes)fail('模型 Content-Length 超過 manifest 上限');
 const bytes=new Uint8Array(await response.arrayBuffer());
 if(bytes.byteLength<1||bytes.byteLength>manifest.maxBytes)fail('模型實際檔案大小超出限制');
 const digest=await (options.digest??sha256Hex)(bytes);
 if(digest.toLowerCase()!==manifest.artifactSha256.toLowerCase())fail('音素模型 SHA-256 驗證失敗');
 assertAbort(options.signal);
 return Object.freeze({bytes,sha256:digest.toLowerCase(),byteLength:bytes.byteLength,manifest});
}

export async function createPhonemeOnnxCpuAdapter(options={}){
 const manifest=validatePhonemeModelManifest(options.manifest);
 const ort=options.ort??await loadPinnedOrtCpuRuntime({importRuntime:options.importRuntime});
 if(!ort?.InferenceSession?.create||typeof ort.Tensor!=='function')fail('ONNX Runtime Web API 不相容');
 const verified=options.verifiedModel??await downloadVerifiedPhonemeModel(manifest,options);
 if(verified.sha256?.toLowerCase()!==manifest.artifactSha256.toLowerCase()||!verified.bytes)fail('必須提供 SHA-256 已驗證的模型 bytes');
 const session=await ort.InferenceSession.create(bytesOf(verified.bytes),{executionProviders:['wasm'],graphOptimizationLevel:'all'});
 if(!session||!Array.isArray(session.inputNames)||!session.inputNames.includes(manifest.inputName)||!Array.isArray(session.outputNames)||!session.outputNames.includes(manifest.outputName)){
  await session?.release?.();fail('ONNX 模型節點名稱與 manifest 不符');
 }
 let released=false;
 const model=Object.freeze({
  async infer(features,shape){
   if(released)fail('音素模型 session 已釋放');
   if(!(features instanceof Float32Array)||!Array.isArray(shape)||shape.length!==2||shape[1]!==manifest.nMels||features.length!==shape[0]*shape[1])fail('Log-Mel 輸入 shape 與模型 manifest 不符');
   const inputTensor=new ort.Tensor('float32',features,[1,shape[0],shape[1]]);
   const outputs=await session.run({[manifest.inputName]:inputTensor});
   const output=outputs?.[manifest.outputName];
   const expected=[1,shape[0],manifest.labels.length];
   if(!output||!(output.data instanceof Float32Array)||!Array.isArray(output.dims)||output.dims.join(',')!==expected.join(','))fail('ONNX 輸出必須符合 [1, frames, labels] 規格');
   return new Float32Array(output.data);
  },
  async recognize(featureResult,recognitionOptions={}){
   return classifyLogMelFrames(featureResult,model,{labels:manifest.labels,confidenceThreshold:recognitionOptions.confidenceThreshold??manifest.confidenceThreshold??0.45,blankLabel:manifest.blankLabel??'sil'});
  },
  async release(){if(!released){released=true;await session.release?.();}},
  metadata:Object.freeze({modelId:manifest.modelId,version:manifest.version,task:manifest.task,artifactSha256:verified.sha256,executionProvider:'wasm',runtime:'onnxruntime-web-cpu',modelWeightsProvided:true})
 });
 return model;
}
