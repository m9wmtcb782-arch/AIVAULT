import test from 'node:test';
import assert from 'node:assert/strict';
import { createAivaultG2pmLyricsProvider } from '../digital-human/g2pm-lyrics-adapter.mjs';
import { g2pMandarinTextUnits } from '../digital-human/mandarin-lyrics-pipeline.mjs';

function fixture(){
 const t=(shape,data)=>({shape,data:new Float32Array(data)});
 const weights={
  'embedding.weight':t([5,1],[0,0,0,0,0]),
  'lstm.weight_ih_l0':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0':t([4],[0,0,0,0]),'lstm.bias_hh_l0':t([4],[0,0,0,0]),
  'lstm.weight_ih_l0_reverse':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0_reverse':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0_reverse':t([4],[0,0,0,0]),'lstm.bias_hh_l0_reverse':t([4],[0,0,0,0]),
  'logit_layer.0.weight':t([1,2],[0,0]),'logit_layer.0.bias':t([1],[0]),
  'logit_layer.2.weight':t([4,1],[0,0,0,0]),'logit_layer.2.bias':t([4],[0,0,0,0])
 };
 const assets={
  charToIndex:{'<UNK>':0,'你':1,'好':2,'行':3,'시':4,'끝':5},
  pronunciationToClass:{ni3:0,hao3:1,hang2:2,xing2:3},
  cedict:{你:['ni3'],好:['hao3'],行:['hang2','xing2']},
  specialTokens:{unk:'<UNK>',bos:'시',eos:'끝'}
 };
 // Align the embedding vocabulary count with all declared character IDs.
 weights['embedding.weight']=t([6,1],[0,0,0,0,0,0]);
 return {weights,assets};
}

test('connects CPU G2pM output to Mandarin lyric units and preserves punctuation',()=>{
 const {weights,assets}=fixture();
 const provider=createAivaultG2pmLyricsProvider({weights,assets,modelRevision:'test-fixture'});
 const analysis=provider.analyze('你好，');
 assert.deepEqual(analysis.pronunciations,['ni3','hao3','，']);
 assert.deepEqual(g2pMandarinTextUnits('你好，',provider),[
  {text:'你',pinyin:'ni3'},
  {text:'好',pinyin:'hao3'}
 ]);
 assert.equal(provider.metadata.modelRevision,'test-fixture');
 assert.equal(provider.metadata.weightsVerified,false);
});

test('explicit character override can rescue an unknown dictionary character',()=>{
 const {weights,assets}=fixture();
 const provider=createAivaultG2pmLyricsProvider({weights,assets,charOverrides:{陌:'mo4'}});
 const result=provider.analyze('陌');
 assert.deepEqual(result.pronunciations,['mo4']);
 assert.equal(result.items[0].source,'CHAR_OVERRIDE');
 assert.equal(result.items[0].requiresReview,false);
});

test('longest phrase override can rescue unknown characters before model validation',()=>{
 const {weights,assets}=fixture();
 const provider=createAivaultG2pmLyricsProvider({weights,assets,phraseOverrides:{陌生:['mo4','sheng1'],陌:['mo4']}});
 const result=provider.analyze('陌生');
 assert.deepEqual(result.pronunciations,['mo4','sheng1']);
 assert.deepEqual(result.items.map(x=>x.source),['PHRASE_OVERRIDE','PHRASE_OVERRIDE']);
});
