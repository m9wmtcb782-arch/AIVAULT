import { createG2pmCpuRuntime } from './g2pm-cpu-runtime.mjs';
const fail=message=>{throw new TypeError(message);};
const REV='170526efad0a3ef9b55a9ad4579f73218f9be06c';
const FILES={
 'char2idx.pkl':{gitBlobSha1:'6a13d290353ebcec0950ecd6c5c2d7579177f0d1',bytes:85262},
 'class2idx.pkl':{gitBlobSha1:'336e8a419d8d86e9df33d8780834ecb0818d15de',bytes:14000},
 'digest_cedict.pkl':{gitBlobSha1:'7a5e07fd35f556ab037335d3fd6c32555f66f1d8',bytes:379072},
 'np_ckpt.pkl':{gitBlobSha1:'ea8198781ee8c6dc589720fcd7048729a41def43',bytes:1607180}
};
const NAMES=['embedding.weight','lstm.weight_ih_l0','lstm.weight_hh_l0','lstm.bias_ih_l0','lstm.bias_hh_l0','lstm.weight_ih_l0_reverse','lstm.weight_hh_l0_reverse','lstm.bias_ih_l0_reverse','lstm.bias_hh_l0_reverse','logit_layer.0.weight','logit_layer.0.bias','logit_layer.2.weight','logit_layer.2.bias'];
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function checkSources(s){
 if(!obj(s)||Object.keys(s).length!==4)fail('sourceFiles 必須包含四份固定官方資產');
 for(const [name,e] of Object.entries(FILES)){
  const a=s[name];
  if(!obj(a)||a.gitBlobSha1!==e.gitBlobSha1||a.bytes!==e.bytes)fail('官方資產來源識別不符：'+name);
  if(typeof a.sha256!=='string'||!/^[a-f0-9]{64}$/i.test(a.sha256))fail('來源 SHA-256 格式錯誤：'+name);
 }
}
function makeWeights(raw){
 if(!obj(raw)||Object.keys(raw).length!==NAMES.length)fail('weights 必須精確包含 13 個官方張量');
 let total=0;const out={};
 for(const name of NAMES){
  const t=raw[name];
  if(!obj(t)||!Array.isArray(t.shape)||t.shape.length<1||t.shape.length>2||!Array.isArray(t.data))fail('張量格式錯誤：'+name);
  let count=1;
  for(const d of t.shape){if(!Number.isSafeInteger(d)||d<1||d>1000000)fail('張量維度無效：'+name);count*=d;if(!Number.isSafeInteger(count)||count>1000000)fail('張量大小超出限制：'+name);}
  if(count!==t.data.length)fail('張量資料長度不符：'+name);
  total+=count;if(total>1000000)fail('總權重元素數超出限制');
  const data=new Float32Array(count);
  for(let i=0;i<count;i++){const v=t.data[i];if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>3.402823466e38)fail('張量含無效數值：'+name);data[i]=v;}
  out[name]={shape:[...t.shape],data};
 }
 return out;
}
export function loadG2pmConvertedAssets(doc){
 if(!obj(doc)||doc.schemaVersion!==1)fail('不支援的 G2pM 資產 schema');
 if(!obj(doc.upstream)||doc.upstream.repository!=='https://github.com/kakaobrain/g2pm'||doc.upstream.revision!==REV||doc.upstream.license!=='Apache-2.0')fail('G2pM 上游版本或授權識別不符');
 checkSources(doc.sourceFiles);
 if(!obj(doc.assets)||!obj(doc.assets.charToIndex)||!obj(doc.assets.pronunciationToClass)||!obj(doc.assets.cedict)||!obj(doc.assets.specialTokens))fail('assets 欄位格式錯誤');
 const weights=makeWeights(doc.weights);
 const sourceCheckpointSha256=doc.sourceFiles['np_ckpt.pkl'].sha256;
 const runtime=createG2pmCpuRuntime({weights,assets:doc.assets,modelRevision:REV,/* source pickle hash is recorded separately, not mislabelled as converted-weight hash */});
 const metadata=Object.freeze({engine:'AIVAULT_G2PM_ASSET_LOADER',schemaVersion:1,upstreamRevision:REV,sourceCheckpointSha256,weightsVerified:false,tensorCount:NAMES.length});
 return Object.freeze({runtime,metadata});
}