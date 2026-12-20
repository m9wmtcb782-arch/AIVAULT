// AIVAULT DH-28: JavaScript CPU port of the G2pM inference core.
// Adapted from mnaoizy/charsiu-js src/g2pm.ts (MIT).
// Upstream neural weights originate from kakaobrain/g2pM (Apache-2.0).
const UNK='<UNK>',BOS='시',EOS='끝',SPLIT='▁';
const fail=m=>{throw new TypeError(m);};
const sigmoid=x=>1/(1+Math.exp(-x));
const product=shape=>shape.reduce((a,b)=>a*b,1);

function validateAssets(assets){
 if(!assets||typeof assets!=='object')fail('G2pM assets 必須是物件');
 const {cedict,char2idx,idx2class,lstm}=assets;
 if(!cedict||typeof cedict!=='object'||Array.isArray(cedict))fail('cedict 格式錯誤');
 if(!char2idx||typeof char2idx!=='object'||Array.isArray(char2idx)||!Number.isInteger(char2idx[UNK])||!Number.isInteger(char2idx[BOS])||!Number.isInteger(char2idx[EOS]))fail('char2idx 缺少必要 token');
 const charIds=Object.values(char2idx),charIdSet=new Set(charIds);
 if(charIds.length<3||charIdSet.size!==charIds.length||charIds.some(id=>!Number.isInteger(id)||id<0||id>=charIds.length))fail('char2idx ID 必須唯一且連續');
 if(!Array.isArray(idx2class)||idx2class.length<1||idx2class.some(x=>typeof x!=='string'||!x))fail('idx2class 格式錯誤');
 if(!lstm||!lstm.manifest||!(lstm.data instanceof Float32Array))fail('lstm 必須包含 manifest 與 Float32Array 權重');
 const weights={};
 for(const [name,spec] of Object.entries(lstm.manifest)){
  if(!spec||!Number.isInteger(spec.offset)||spec.offset<0||!Array.isArray(spec.shape)||spec.shape.length<1||spec.shape.some(x=>!Number.isInteger(x)||x<1))fail('權重規格錯誤：'+name);
  const len=product(spec.shape);
  if(spec.offset+len>lstm.data.length)fail('權重超出資料範圍：'+name);
  weights[name]={data:lstm.data.subarray(spec.offset,spec.offset+len),shape:spec.shape};
 }
 const required={
  'embedding.weight':[null,64],
  'lstm.weight_ih_l0':[128,64],
  'lstm.weight_hh_l0':[128,32],
  'lstm.bias_ih_l0':[128],
  'lstm.bias_hh_l0':[128],
  'lstm.weight_ih_l0_reverse':[128,64],
  'lstm.weight_hh_l0_reverse':[128,32],
  'lstm.bias_ih_l0_reverse':[128],
  'lstm.bias_hh_l0_reverse':[128],
  'logit_layer.0.weight':[32,64],
  'logit_layer.0.bias':[32],
  'logit_layer.2.weight':[idx2class.length,32],
  'logit_layer.2.bias':[idx2class.length]
 };
 for(const [name,shape] of Object.entries(required)){
  const w=weights[name];
  if(!w||w.shape.length!==shape.length||shape.some((n,i)=>n!==null&&w.shape[i]!==n))fail('模型權重 shape 不符：'+name);
 }
 if(weights['embedding.weight'].shape[0]!==charIds.length)fail('embedding rows 必須等於 char2idx 字典大小');
 if(lstm.data.some(x=>!Number.isFinite(x)))fail('模型權重含非有限數值');
 return {weights,H:32,E:64};
}

export class AivaultG2pM {
 constructor(assets,{modelId='kakaobrain/g2pM',modelVersion='unverified',assetSha256=null,assetsVerified=false}={}){
  const checked=validateAssets(assets);
  this.cedict=assets.cedict;this.char2idx=assets.char2idx;this.idx2class=assets.idx2class;
  this.w=checked.weights;this.H=checked.H;this.E=checked.E;
  this.modelId=modelId;this.version=modelVersion;this.weightsVerified=assetsVerified===true;
  this.metadata=Object.freeze({engine:'AIVAULT_G2PM_JS_CPU',modelId,modelVersion,assetSha256,weightsVerified:this.weightsVerified,architecture:'1-layer BiLSTM + 2-layer FC',hiddenSize:32,embeddingSize:64});
 }
 emb(idx){const start=idx*this.E;return this.w['embedding.weight'].data.subarray(start,start+this.E);}
 affine(W,b,x){
  const out=W.shape[0],inn=W.shape[1],y=new Float64Array(out);
  for(let o=0;o<out;o++){let s=b.data[o],r=o*inn;for(let i=0;i<inn;i++)s+=W.data[r+i]*x[i];y[o]=s;}
  return y;
 }
 lstmCell(x,prevH,prevC,dir){
  const H=this.H;
  const ih=this.affine(this.w['lstm.weight_ih_l0'+dir],this.w['lstm.bias_ih_l0'+dir],x);
  const hh=this.affine(this.w['lstm.weight_hh_l0'+dir],this.w['lstm.bias_hh_l0'+dir],prevH);
  const h=new Float64Array(H),c=new Float64Array(H);
  for(let k=0;k<H;k++){
   const i=sigmoid(ih[k]+hh[k]),f=sigmoid(ih[H+k]+hh[H+k]);
   const g=Math.tanh(ih[2*H+k]+hh[2*H+k]),o=sigmoid(ih[3*H+k]+hh[3*H+k]);
   c[k]=f*prevC[k]+i*g;h[k]=o*Math.tanh(c[k]);
  }
  return [h,c];
 }
 classify(x){
  const h0=this.affine(this.w['logit_layer.0.weight'],this.w['logit_layer.0.bias'],x);
  for(let i=0;i<h0.length;i++)if(h0[i]<0)h0[i]=0;
  const logits=this.affine(this.w['logit_layer.2.weight'],this.w['logit_layer.2.bias'],h0);
  let best=0;for(let i=1;i<logits.length;i++)if(logits[i]>logits[best])best=i;
  return best;
 }
 inferPolyphoneIndices(inputIds,targetIdx){
  const L=inputIds.length,H=this.H,fw=[];
  let h=new Float64Array(H),c=new Float64Array(H);
  for(let t=0;t<L;t++){[h,c]=this.lstmCell(this.emb(inputIds[t]),h,c,'');fw.push(h);}
  h=new Float64Array(H);c=new Float64Array(H);const bwRev=[];
  for(let t=0;t<L;t++){[h,c]=this.lstmCell(this.emb(inputIds[L-1-t]),h,c,'_reverse');bwRev.push(h);}
  const bw=bwRev.reverse();
  return targetIdx.map(ti=>{const merged=new Float64Array(2*H);merged.set(fw[ti],0);merged.set(bw[ti],H);return this.classify(merged);});
 }
 predict(text,options={}){return this.convert(text,{tone:options.tone!==false,charSplit:options.charSplit!==false});}
 convert(text,{tone=true,charSplit=true}={}){
  if(typeof text!=='string'||[...text].length>10000)fail('文字必須是字串且不超過 10,000 個 Unicode 字元');
  const chars=[...text],ids=[],poly=[],pros=[];
  for(let i=0;i<chars.length;i++){
   const ch=chars[i];ids.push(this.char2idx[ch]??this.char2idx[UNK]);
   const pronunciations=this.cedict[ch];
   if(pronunciations){
    if(!Array.isArray(pronunciations)||pronunciations.length<1||pronunciations.some(p=>typeof p!=='string'||!p.trim()))fail('CEDICT 字典項目格式錯誤：'+ch);
    if(pronunciations.length>1){poly.push(i);pros.push(SPLIT);}
    else pros.push(tone?pronunciations[0]:pronunciations[0].slice(0,-1));
   }else pros.push(ch);
  }
  if(poly.length>512)fail('單次多音字推理最多 512 個多音字字元；請依句子或歌詞行分段處理');
  if(poly.length){
   const pred=this.inferPolyphoneIndices([this.char2idx[BOS],...ids,this.char2idx[EOS]],poly.map(i=>i+1));
   for(let k=0;k<poly.length;k++){
    let p=this.idx2class[pred[k]];
    if(typeof p!=='string')fail('模型輸出 class 不存在：'+pred[k]);
    if(!tone)p=p.slice(0,-1);
    pros[poly[k]]=p;
   }
  }
  if(charSplit)return pros;
  let joined='';
  for(let p of pros){if(p.length===1)joined+=p;else{if(joined.length&&joined.at(-1)!=='|')p='|'+p;joined+=p+'|';}}
  if(joined.endsWith('|'))joined=joined.slice(0,-1);
  return joined.split('|');
 }
}
