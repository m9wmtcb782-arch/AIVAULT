import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { loadAivaultG2pM } from '../digital-human/g2pm-asset-loader.mjs';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function fixtures(){
 const cedict={你:['ni3'],行:['xing2','hang2']};
 const char2idx={'<UNK>':0,'시':1,'끝':2,'你':3,'行':4};
 const idx2class=['hang2','xing2'];
 const shapes={
  'embedding.weight':[5,64],'lstm.weight_ih_l0':[128,64],'lstm.weight_hh_l0':[128,32],
  'lstm.bias_ih_l0':[128],'lstm.bias_hh_l0':[128],
  'lstm.weight_ih_l0_reverse':[128,64],'lstm.weight_hh_l0_reverse':[128,32],
  'lstm.bias_ih_l0_reverse':[128],'lstm.bias_hh_l0_reverse':[128],
  'logit_layer.0.weight':[32,64],'logit_layer.0.bias':[32],
  'logit_layer.2.weight':[2,32],'logit_layer.2.bias':[2]
 };
 const manifest={};let offset=0;
 for(const [name,shape] of Object.entries(shapes)){manifest[name]={offset,shape};offset+=shape.reduce((a,b)=>a*b,1);}
 const weights=new Float32Array(offset);weights[manifest['logit_layer.2.bias'].offset]=1;
 const binary=new Uint8Array(weights.length*4);const view=new DataView(binary.buffer);
 for(let i=0;i<weights.length;i++)view.setFloat32(i*4,weights[i],true);
 const enc=x=>new TextEncoder().encode(JSON.stringify(x));
 const assets={
  'g2pm_cedict.json':enc(cedict),'g2pm_char2idx.json':enc(char2idx),
  'g2pm_idx2class.json':enc(idx2class),'g2pm_lstm.json':enc(manifest),
  'g2pm_lstm.bin':binary
 };
 const sha256=Object.fromEntries(Object.entries(assets).map(([k,v])=>[k,hash(v)]));
 return {assets,sha256};
}
test('loads and runs only when every asset SHA-256 matches',async()=>{
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const {assets,sha256}=fixtures(),requested=[];
 const fetchImpl=async url=>{const name=new URL(url).pathname.split('/').pop();requested.push(name);return new Response(assets[name],{status:200});};
 const loaded=await loadAivaultG2pM({baseUrl:'https://assets.example/model/',sha256,fetchImpl,modelVersion:'test'});
 assert.deepEqual(requested,['g2pm_cedict.json','g2pm_char2idx.json','g2pm_idx2class.json','g2pm_lstm.json','g2pm_lstm.bin']);
 assert.deepEqual(loaded.model.convert('你行'),['ni3','hang2']);
 assert.equal(loaded.metadata.weightsVerified,true);
});
test('rejects an asset whose bytes do not match its expected digest',async()=>{
 Object.defineProperty(globalThis,'crypto',{value:webcrypto,configurable:true});
 const {assets,sha256}=fixtures();
 const fetchImpl=async url=>{const name=new URL(url).pathname.split('/').pop();const bytes=assets[name].slice();if(name==='g2pm_lstm.bin')bytes[0]^=1;return new Response(bytes,{status:200});};
 await assert.rejects(()=>loadAivaultG2pM({baseUrl:'https://assets.example/model/',sha256,fetchImpl}),/SHA-256 不符/);
});
test('requires SHA-256 for every file and rejects failed downloads',async()=>{
 await assert.rejects(()=>loadAivaultG2pM({sha256:{},fetchImpl:async()=>new Response('',{status:200})}),/SHA-256/);
 await assert.rejects(()=>loadAivaultG2pM({sha256:Object.fromEntries(['g2pm_cedict.json','g2pm_char2idx.json','g2pm_idx2class.json','g2pm_lstm.json','g2pm_lstm.bin'].map(k=>[k,'0'.repeat(64)])),fetchImpl:async()=>new Response('',{status:404})}),/HTTP 404/);
});
