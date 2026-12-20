import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectG2pmCheckpoint } from '../digital-human/g2pm-checkpoint-audit.mjs';
const REV='170526efad0a3ef9b55a9ad4579f73218f9be06c';
function fixture(){
 const tensors={};
 const add=(name,shape)=>{const n=shape.reduce((a,b)=>a*b,1);tensors[name]={shape,data:new Array(n).fill(0)};};
 add('embedding.weight',[4943,64]);
 for(const n of ['lstm.weight_ih_l0','lstm.weight_hh_l0','lstm.weight_ih_l0_reverse','lstm.weight_hh_l0_reverse'])add(n,[256,64]);
 for(const n of ['lstm.bias_ih_l0','lstm.bias_hh_l0','lstm.bias_ih_l0_reverse','lstm.bias_hh_l0_reverse'])add(n,[256]);
 add('logit_layer.0.weight',[64,128]);add('logit_layer.0.bias',[64]);
 add('logit_layer.2.weight',[1324,64]);add('logit_layer.2.bias',[1324]);
 const charToIndex={},pronunciationToClass={};
 for(let i=0;i<4943;i++)charToIndex['char_'+i]=i;
 for(let i=0;i<1324;i++)pronunciationToClass['pron_'+i]=i;
 return {schemaVersion:1,upstream:{revision:REV},weights:tensors,assets:{charToIndex,pronunciationToClass}};
}
test('accepts upstream architecture dimensions and 477228 parameter count',()=>{
 const result=inspectG2pmCheckpoint(fixture());
 assert.equal(result.status,'STRUCTURE_VALID');assert.equal(result.parameterCount,477228);assert.equal(result.weightsVerified,false);
});
test('rejects wrong embedding width',()=>{
 const doc=fixture();doc.weights['embedding.weight'].shape=[4943,63];
 assert.throws(()=>inspectG2pmCheckpoint(doc),/embedding/);
});
test('rejects a changed parameter count',()=>{
 const doc=fixture();doc.weights['logit_layer.2.bias'].data[0]=1;
 // Parameter count is shape-derived, so changing values alone must not alter the count.
 assert.equal(inspectG2pmCheckpoint(doc).parameterCount,477228);
 doc.weights['logit_layer.2.bias'].shape=[1323];
 assert.throws(()=>inspectG2pmCheckpoint(doc),/資料長度不符|輸出層形狀不符|參數總數不符/);
});
test('rejects duplicate or missing dictionary indices',()=>{
 const doc=fixture();doc.assets.charToIndex.char_1=0;
 assert.throws(()=>inspectG2pmCheckpoint(doc),/連續索引/);
});
