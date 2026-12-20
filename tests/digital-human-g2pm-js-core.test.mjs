import test from 'node:test';
import assert from 'node:assert/strict';
import { AivaultG2pM } from '../digital-human/g2pm-js-core.mjs';

function makeAssets(){
 const char2idx={'<UNK>':0,'시':1,'끝':2,'你':3,'行':4};
 const shapes={
  'embedding.weight':[5,64],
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
  'logit_layer.2.weight':[2,32],
  'logit_layer.2.bias':[2]
 };
 const manifest={};let offset=0;
 for(const [name,shape] of Object.entries(shapes)){manifest[name]={offset,shape};offset+=shape.reduce((a,b)=>a*b,1);}
 const data=new Float32Array(offset);
 data[manifest['logit_layer.2.bias'].offset]=1;
 return {cedict:{你:['ni3'],行:['xing2','hang2']},char2idx,idx2class:['hang2','xing2'],lstm:{manifest,data}};
}

test('loads shape-checked model assets and returns per-character tone pinyin',()=>{
 const model=new AivaultG2pM(makeAssets());
 assert.deepEqual(model.convert('你行',{charSplit:true}),['ni3','hang2']);
 assert.deepEqual(model.predict('你行',{charSplit:true,tone:true}),['ni3','hang2']);
 assert.deepEqual(model.convert('你行',{charSplit:false}),['ni3','hang2']);
 assert.equal(model.metadata.engine,'AIVAULT_G2PM_JS_CPU');
 assert.equal(model.weightsVerified,false);
});
test('supports tone removal and preserves punctuation/non-Chinese characters',()=>{
 const model=new AivaultG2pM(makeAssets());
 assert.deepEqual(model.convert('你!A',{tone:false,charSplit:true}),['ni','!','A']);
});
test('rejects incomplete model tensors and invalid vocabulary indices',()=>{
 const assets=makeAssets();
 delete assets.lstm.manifest['lstm.weight_ih_l0'];
 assert.throws(()=>new AivaultG2pM(assets),/模型權重 shape 不符/);
 const broken=makeAssets();broken.char2idx['坏']=999;
 assert.throws(()=>new AivaultG2pM(broken),/char2idx ID/);
});
test('rejects empty pronunciation entries in the dictionary',()=>{
 const assets=makeAssets();assets.cedict['你']=[];
 assert.throws(()=>new AivaultG2pM(assets).convert('你'),/CEDICT 字典項目格式錯誤/);
});
test('rejects non-finite weight values',()=>{
 const assets=makeAssets();assets.lstm.data[0]=NaN;
 assert.throws(()=>new AivaultG2pM(assets),/非有限/);
});

test('bounds long polyphone inference requests before CPU execution',()=>{
 const model=new AivaultG2pM(makeAssets());
 const text='行'.repeat(513);
 assert.throws(()=>model.convert(text,{charSplit:true}),/最多 512 個多音字字元/);
});
