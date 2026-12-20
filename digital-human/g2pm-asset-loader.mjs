import { AivaultG2pM } from './g2pm-js-core.mjs';

const ASSET_NAMES=Object.freeze(['g2pm_cedict.json','g2pm_char2idx.json','g2pm_idx2class.json','g2pm_lstm.json','g2pm_lstm.bin']);
const DEFAULT_BASE='https://cdn.jsdelivr.net/npm/charsiu-js@0.2.0/assets/';

function fail(m){throw new TypeError(m);}
async function sha256Hex(bytes){
 if(!globalThis.crypto?.subtle)fail('此瀏覽器缺少 Web Crypto SHA-256');
 const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function fetchVerified(url,expectedSha256,fetchImpl){
 if(!/^[a-f0-9]{64}$/i.test(expectedSha256??''))fail('每個模型資產都必須提供已核對的 SHA-256');
 const response=await fetchImpl(url,{mode:'cors',credentials:'omit',cache:'force-cache'});
 if(!response.ok)fail('模型資產下載失敗：HTTP '+response.status+' '+url);
 const bytes=await response.arrayBuffer();
 const actual=await sha256Hex(bytes);
 if(actual.toLowerCase()!==expectedSha256.toLowerCase())fail('模型資產 SHA-256 不符：'+url);
 return bytes;
}

/**
 * Loads the public charsiu-js 0.2.0 G2pM assets, but only when the caller
 * supplies independently verified SHA-256 digests for every file.
 * No transcript, microphone data or audio is sent to the asset host.
 */
export async function loadAivaultG2pM({baseUrl=DEFAULT_BASE,sha256,fetchImpl=globalThis.fetch,signal,modelVersion='charsiu-js@0.2.0'}={}){
 if(typeof fetchImpl!=='function')fail('fetch 不可用');
 if(!sha256||typeof sha256!=='object')fail('必須提供模型資產 SHA-256 清單');
 if(signal?.aborted)throw new DOMException('Aborted','AbortError');
 const files={};
 for(const name of ASSET_NAMES){
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
  const url=new URL(name,baseUrl).toString();
  files[name]=await fetchVerified(url,sha256[name],fetchImpl);
 }
 const decodeJson=name=>JSON.parse(new TextDecoder().decode(files[name]));
 const manifest=decodeJson('g2pm_lstm.json');
 const binary=files['g2pm_lstm.bin'];
 if(binary.byteLength%4!==0)fail('G2pM binary 權重長度不是 4-byte 對齊');
 const view=new DataView(binary),weights=new Float32Array(binary.byteLength/4);
 for(let i=0;i<weights.length;i++)weights[i]=view.getFloat32(i*4,true);
 const assets={
  cedict:decodeJson('g2pm_cedict.json'),
  char2idx:decodeJson('g2pm_char2idx.json'),
  idx2class:decodeJson('g2pm_idx2class.json'),
  lstm:{manifest,data:weights}
 };
 const model=new AivaultG2pM(assets,{modelVersion,assetSha256:ASSET_NAMES.map(n=>sha256[n].toLowerCase()).join(':')});
 return Object.freeze({model,assetsLoaded:Object.freeze(ASSET_NAMES.slice()),metadata:model.metadata});
}
