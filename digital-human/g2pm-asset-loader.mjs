import { AivaultG2pM } from './g2pm-js-core.mjs';

const ASSET_NAMES=Object.freeze(['g2pm_cedict.json','g2pm_char2idx.json','g2pm_idx2class.json','g2pm_lstm.json','g2pm_lstm.bin']);
const UPSTREAM_COMMIT='5cdd09f6366cf51cfc63f39a2b9978a219882ca2';
const MAX_ASSET_BYTES=Object.freeze({'g2pm_cedict.json':250000,'g2pm_char2idx.json':100000,'g2pm_idx2class.json':20000,'g2pm_lstm.json':5000,'g2pm_lstm.bin':1800000});
const DEFAULT_BASE='https://raw.githubusercontent.com/mnaoizy/charsiu-js/'+UPSTREAM_COMMIT+'/assets/';
export const AIVAULT_G2PM_ASSET_SHA256=Object.freeze({
 'g2pm_cedict.json':'1ba00927850fc390243f9ca0f0f8f9e0bf73020f1ed0dd5d6c92438a8843bc09',
 'g2pm_char2idx.json':'515f2a1c8a90153a3079e5e147b75fc5558ab03114816be567b9ecc85d9a33f0',
 'g2pm_idx2class.json':'5a13a81d8b219b63f3f584f9f0e8e604dca91ec4268f5528798e5c79254b8863',
 'g2pm_lstm.json':'13b1b50980ad87af521468d79b7cb038021652ef65cd757a7de0000e33a8f0a2',
 'g2pm_lstm.bin':'e460f9e1d342406a57557766690d54c5b40c7a0bc55c7c211b6dae89f5c4db0c'
});

function fail(m){throw new TypeError(m);}
async function sha256Hex(bytes){
 if(!globalThis.crypto?.subtle)fail('此瀏覽器缺少 Web Crypto SHA-256');
 const digest=await globalThis.crypto.subtle.digest('SHA-256',bytes);
 return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,'0')).join('');
}
async function fetchVerified(url,expectedSha256,fetchImpl,signal){
 if(!/^[a-f0-9]{64}$/i.test(expectedSha256??''))fail('每個模型資產都必須提供已核對的 SHA-256');
 const response=await fetchImpl(url,{mode:'cors',credentials:'omit',cache:'force-cache',signal});
 if(!response.ok)fail('模型資產下載失敗：HTTP '+response.status+' '+url);
 const bytes=await response.arrayBuffer();
 if(bytes.byteLength>MAX_ASSET_BYTES[new URL(url).pathname.split('/').pop()])fail('模型資產超過大小上限：'+url);
 const actual=await sha256Hex(bytes);
 if(actual.toLowerCase()!==expectedSha256.toLowerCase())fail('模型資產 SHA-256 不符：'+url);
 return bytes;
}

/**
 * Loads the public charsiu-js 0.2.0 G2pM assets, but only when the caller
 * supplies independently verified SHA-256 digests for every file.
 * No transcript, microphone data or audio is sent to the asset host.
 */
export async function loadAivaultG2pM({baseUrl=DEFAULT_BASE,sha256=AIVAULT_G2PM_ASSET_SHA256,fetchImpl=globalThis.fetch,signal,modelVersion='charsiu-js@'+UPSTREAM_COMMIT}={}){
 if(typeof fetchImpl!=='function')fail('fetch 不可用');
 if(!sha256||typeof sha256!=='object')fail('必須提供模型資產 SHA-256 清單');
 if(signal?.aborted)throw new DOMException('Aborted','AbortError');
 const files={};
 for(const name of ASSET_NAMES){
  if(signal?.aborted)throw new DOMException('Aborted','AbortError');
  const url=new URL(name,baseUrl).toString();
  files[name]=await fetchVerified(url,sha256[name],fetchImpl,signal);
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
 const model=new AivaultG2pM(assets,{modelVersion,assetSha256:sha256['g2pm_lstm.bin'],assetsVerified:true});
 return Object.freeze({model,assetsLoaded:Object.freeze(ASSET_NAMES.slice()),assetDigests:Object.freeze({...sha256}),metadata:model.metadata,upstreamCommit:UPSTREAM_COMMIT});
}
