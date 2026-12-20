import test from 'node:test';
import assert from 'node:assert/strict';
import { AivaultG2pM } from '../digital-human/g2pm-js-core.mjs';
import { alignMandarinLyrics } from '../digital-human/mandarin-lyrics-pipeline.mjs';

function syntheticG2p(){
 const char2idx={'<UNK>':0,'시':1,'끝':2,'你':3};
 const shapes={'embedding.weight':[4,64],'lstm.weight_ih_l0':[128,64],'lstm.weight_hh_l0':[128,32],'lstm.bias_ih_l0':[128],'lstm.bias_hh_l0':[128],'lstm.weight_ih_l0_reverse':[128,64],'lstm.weight_hh_l0_reverse':[128,32],'lstm.bias_ih_l0_reverse':[128],'lstm.bias_hh_l0_reverse':[128],'logit_layer.0.weight':[32,64],'logit_layer.0.bias':[32],'logit_layer.2.weight':[1,32],'logit_layer.2.bias':[1]};
 const manifest={};let offset=0;for(const [name,shape] of Object.entries(shapes)){manifest[name]={offset,shape};offset+=shape.reduce((a,b)=>a*b,1);}
 return new AivaultG2pM({cedict:{你:['ni3']},char2idx,idx2class:['unused1'],lstm:{manifest,data:new Float32Array(offset)}});
}
function makeFrameLogits(){
 const labels=['n','n','i3','i3'],vocab={'[SIL]':0,n:1,i3:2},out=new Float32Array(labels.length*3);
 for(let i=0;i<labels.length;i++){out.fill(-8,i*3,(i+1)*3);out[i*3+vocab[labels[i]]]=8;}
 return {out,vocab};
}
test('connects actual G2pM JS interface to DH-26 lyric alignment contract',async()=>{
 const g2p=syntheticG2p(),{out,vocab}=makeFrameLogits();
 const acousticModel={async infer(){return {sampleRate:16000,frameResolutionSeconds:.01,frameCount:4,vocabSize:3,frameLogits:out,model:{sha256:'a'.repeat(64)}};}};
 const result=await alignMandarinLyrics({text:'你',pcm:new Float32Array(1600),g2p,acousticModel,phoneVocabulary:vocab,sourceAudioSha256:'b'.repeat(64)});
 assert.deepEqual(result.unitSegments.map(x=>x.pinyin),['ni3']);
 assert.equal(result.sourceAudioSha256,'b'.repeat(64));
 assert.equal(result.model.sha256,'a'.repeat(64));
 assert.equal(result.syllableCount,1);
});
