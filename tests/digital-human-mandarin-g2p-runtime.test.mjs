import test from 'node:test';
import assert from 'node:assert/strict';
import { createMandarinG2pRuntime, createG2pMModelAdapter } from '../digital-human/mandarin-g2p-runtime.mjs';

test('converts one Unicode text unit to one tone-number pinyin item and preserves confidence',()=>{
 const model={modelId:'fake-g2pm',version:'test',weightsVerified:false,predict:()=>[{pinyin:'ni3',confidence:.99},{pinyin:'hao3',confidence:.98},{pinyin:'，'}]};
 const g2p=createMandarinG2pRuntime({model});
 const r=g2p.analyze('你好，');
 assert.deepEqual(r.pronunciations,['ni3','hao3','，']);
 assert.equal(r.items[0].confidence,.99);
 assert.equal(r.items[0].requiresReview,false);
 assert.equal(r.items[2].requiresReview,false);
 assert.equal(r.reviewRequired,false);
});
test('phrase overrides take precedence over model output and handle Unicode offsets',()=>{
 const model={predict:()=>['hang2','xing2','，','ni3']};
 const g2p=createMandarinG2pRuntime({model,phraseOverrides:{'銀行':['yin2','hang2']}});
 const r=g2p.analyze('銀行，你');
 assert.deepEqual(r.pronunciations,['yin2','hang2','，','ni3']);
 assert.equal(r.items[0].source,'PHRASE_OVERRIDE');
 assert.equal(r.items[1].source,'PHRASE_OVERRIDE');
});
test('character overrides supersede model output',()=>{
 const g2p=createMandarinG2pRuntime({model:{predict:()=>['hang2','hao3']},charOverrides:{行:'xing2'}});
 assert.deepEqual(g2p.convert('行好'),['xing2','hao3']);
});
test('longest phrase override wins when overrides overlap',()=>{
 const g2p=createMandarinG2pRuntime({model:{predict:()=>['zhong4','qing4','chong2','xin1']},phraseOverrides:{重庆:['chong2','qing4'],'重庆重':['chong2','qing4','zhong4']}});
 assert.deepEqual(g2p.convert('重庆重'),['chong2','qing4','zhong4']);
});
test('rejects model output with wrong alignment length or missing tone',()=>{
 assert.throws(()=>createMandarinG2pRuntime({model:{predict:()=>['ni3']}}).convert('你好'),/一對一/);
 assert.throws(()=>createMandarinG2pRuntime({model:{predict:()=>['ni','hao3']}}).convert('你好'),/帶聲調拼音/);
});
test('flags missing or low confidence for speech units but not punctuation',()=>{
 const g2p=createMandarinG2pRuntime({model:{predict:()=>[{pinyin:'ni3',confidence:.4},{pinyin:'hao3'},{pinyin:'！'}]}});
 const r=g2p.analyze('你好！');
 assert.equal(r.items[0].requiresReview,true);
 assert.equal(r.items[1].requiresReview,true);
 assert.equal(r.items[2].requiresReview,false);
 assert.equal(r.reviewRequired,true);
});
test('rejects invalid model confidence values',()=>{
 const g2p=createMandarinG2pRuntime({model:{predict:()=>[{pinyin:'ni3',confidence:1.2}]}});
 assert.throws(()=>g2p.convert('你'),/confidence 必須介於 0 至 1/);
});
test('rejects malformed phrase and character dictionaries',()=>{
 assert.throws(()=>createMandarinG2pRuntime({model:{predict:()=>['ni3']},phraseOverrides:{你好:['ni3']}}),/逐字/);
 assert.throws(()=>createMandarinG2pRuntime({model:{predict:()=>['ni3']},charOverrides:{你好:'ni3'}}),/一個 Unicode 字元/);
});
test('G2pM adapter passes char-split and tone options to the model runtime',()=>{
 let received;
 const adapter=createG2pMModelAdapter({runtime:{infer(text,options){received={text,options};return ['ni3'];}},version:'candidate'});
 assert.deepEqual(adapter.predict('你',{charSplit:true,tone:true}),['ni3']);
 assert.deepEqual(received,{text:'你',options:{charSplit:true,tone:true}});
 assert.equal(adapter.weightsVerified,false);
});
