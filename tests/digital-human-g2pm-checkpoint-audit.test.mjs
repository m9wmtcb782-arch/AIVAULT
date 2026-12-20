import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectG2pmCheckpoint } from '../digital-human/g2pm-checkpoint-audit.mjs';
const REV='170526efad0a3ef9b55a9ad4579f73218f9be06c';
function fixture(){
 const tensors={};
 const add=(name,shape)=>{const n=shape.reduce((a,b)=>a*b,1);tensors[name]={shape,data:new Array(n).fill(0)};};
 add('embedding.weight',[5398,64]);
 add('lstm.weight_ih_l0',[128,64]);add('lstm.weight_hh_l0',[128,32]);
 add('lstm.bias_ih_l0',[128]);add('lstm.bias_hh_l0',[128]);
 add('lstm.weight_ih_l0_reverse',[128,64]);add('lstm.weight_hh_l0_reverse',[128,32]);
 add('lstm.bias_ih_l0_reverse',[128]);add('lstm.bias_hh_l0_reverse',[128]);
 add('logit_layer.0.weight',[32,64]);add('logit_layer.0.bias',[32]);
 add('logit_layer.2.weight',[876,32]);add('logit_layer.2.bias',[876]);
 const charToIndex={},pronunciationToClass={};
 for(let i=0;i<5398;i++)charToIndex['char_'+i]=i;
 for(let i=0;i<876;i++)pronunciationToClass['pron_'+i]=i;
 return {schemaVersion:1,upstream:{revision:REV},weights:tensors,assets:{charToIndex,pronunciationToClass}};
}
test('accepts the hash-pinned checkpoint architecture and measured 401548 parameters',()=>{
 const result=inspectG2pmCheckpoint(fixture());
 assert.equal(result.status,'STRUCTURE_VALID');
 assert.equal(result.parameterCount,401548);
 assert.equal(result.hiddenSize,32);
 assert.equal(result.fcHiddenSize,32);
 assert.equal(result.publishedReadmeParameterCount,477228);
 assert.equal(result.readmeCountMatchesCheckpoint,false);
 assert.equal(result.weightsVerified,false);
});
test('rejects wrong embedding width',()=>{
 const doc=fixture();doc.weights['embedding.weight'].shape=[5398,63];
 assert.throws(()=>inspectG2pmCheckpoint(doc),/embedding|資料長度/);
});
test('rejects changed output-layer dimensions',()=>{
 const doc=fixture();doc.weights['logit_layer.2.weight'].shape=[875,32];
 assert.throws(()=>inspectG2pmCheckpoint(doc),/資料長度|輸出層|參數總數/);
});
test('rejects duplicate or missing dictionary indices',()=>{
 const doc=fixture();doc.assets.charToIndex.char_1=0;
 assert.throws(()=>inspectG2pmCheckpoint(doc),/連續索引/);
});
