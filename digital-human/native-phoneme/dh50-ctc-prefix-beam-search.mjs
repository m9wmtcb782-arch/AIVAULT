/**
 * DH-50 CPU CTC prefix beam search.
 * Decodes frame logits into ranked token sequences; independent of any acoustic model.
 */
const NEG=-Infinity;
function logAdd(a,b){
 if(a===NEG)return b;if(b===NEG)return a;
 const m=Math.max(a,b);return m+Math.log(Math.exp(a-m)+Math.exp(b-m));
}
function logSoftmax(row){
 const max=Math.max(...row),sum=row.reduce((s,v)=>s+Math.exp(v-max),0);
 if(!Number.isFinite(max)||!Number.isFinite(sum)||sum<=0)throw new TypeError("Invalid DH-50 logits");
 const z=max+Math.log(sum);return row.map(v=>v-z);
}
function validate(logits,options){
 if(!Array.isArray(logits)||!logits.length||!Array.isArray(logits[0])||logits[0].length<2||
  logits.some(r=>!Array.isArray(r)||r.length!==logits[0].length||!r.every(Number.isFinite)))
  throw new TypeError("logits must be a non-empty finite [frames,classes] matrix");
 const blankIndex=options.blankIndex??0,beamWidth=options.beamWidth??10,topK=options.topK??5;
 if(!Number.isInteger(blankIndex)||blankIndex<0||blankIndex>=logits[0].length)throw new RangeError("blankIndex outside class range");
 if(!Number.isInteger(beamWidth)||beamWidth<1||beamWidth>256)throw new RangeError("beamWidth must be 1..256");
 if(!Number.isInteger(topK)||topK<1||topK>beamWidth)throw new RangeError("topK must be 1..beamWidth");
 if(options.labels!==undefined&&(!Array.isArray(options.labels)||options.labels.length!==logits[0].length))throw new TypeError("labels length must match logits classes");
 return {blankIndex,beamWidth,topK,labels:options.labels};
}
function keyOf(tokens){return tokens.join(",");}
function ranked(map,width){
 return [...map.values()].sort((a,b)=>{
  const sa=logAdd(a.pb,a.pnb),sb=logAdd(b.pb,b.pnb);
  if(sb!==sa)return sb-sa;
  return keyOf(a.tokens).localeCompare(keyOf(b.tokens));
 }).slice(0,width);
}
export function decodeCtcPrefixBeamSearch(logits,options={}){
 const {blankIndex,beamWidth,topK,labels}=validate(logits,options);
 let beams=new Map([["",{tokens:[],pb:0,pnb:NEG}]]);
 for(const row of logits){
  const lp=logSoftmax(row),next=new Map();
  const get=(tokens)=>{const key=keyOf(tokens);let item=next.get(key);if(!item){item={tokens,pb:NEG,pnb:NEG};next.set(key,item);}return item;};
  for(const beam of beams.values()){
   const total=logAdd(beam.pb,beam.pnb),same=get(beam.tokens);
   same.pb=logAdd(same.pb,total+lp[blankIndex]);
   for(let c=0;c<lp.length;c++){
    if(c===blankIndex)continue;
    const last=beam.tokens.at(-1);
    if(c===last){
     same.pnb=logAdd(same.pnb,beam.pnb+lp[c]);
     const extended=get([...beam.tokens,c]);
     extended.pnb=logAdd(extended.pnb,beam.pb+lp[c]);
    }else{
     const extended=get([...beam.tokens,c]);
     extended.pnb=logAdd(extended.pnb,total+lp[c]);
    }
   }
  }
  beams=new Map(ranked(next,beamWidth).map(x=>[keyOf(x.tokens),x]));
 }
 return ranked(beams,topK).map(item=>{
  const logProbability=logAdd(item.pb,item.pnb),tokens=[...item.tokens];
  return {tokens,labels:labels?tokens.map(i=>labels[i]):undefined,logProbability,
   probability:Math.exp(logProbability)};
 });
}
