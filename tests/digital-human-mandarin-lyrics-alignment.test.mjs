import test from 'node:test';
import assert from 'node:assert/strict';
import { mandarinSyllablesToPhoneSequence, forcedAlignMandarinLogits, createMandarinPhoneVocabulary } from '../digital-human/mandarin-lyrics-alignment.mjs';
import { g2pMandarinTextUnits, alignMandarinLyrics } from '../digital-human/mandarin-lyrics-pipeline.mjs';

const vocab={'[SIL]':0,m:1,a3:2,n:3,i3:4,'zh':5,'iii4':6,rr:7};
function logitsFor(labels){
 const frames=labels.length,V=Object.keys(vocab).length,out=new Float32Array(frames*V);
 for(let f=0;f<frames;f++){out.fill(-8,f*V,(f+1)*V);out[f*V+vocab[labels[f]]]=8;}
 return out;
}
const silenceAndMa=['[SIL]','[SIL]','m','m','a3','a3','[SIL]','[SIL]'];
test('splits Mandarin syllables into model vocabulary phones and retains unit mapping',()=>{
 const r=mandarinSyllablesToPhoneSequence([{text:'媽',pinyin:'ma1'},{text:'你',pinyin:'ni3'}],{'[SIL]':0,m:1,a1:2,n:3,i3:4});
 assert.deepEqual(r.phones,['m','a1','n','i3']);assert.deepEqual(r.phoneToUnit,[0,0,1,1]);
});
test('applies Charsiu Mandarin orthographic transforms and retroflex/rhyme rules',()=>{
 const r=mandarinSyllablesToPhoneSequence([{text:'去',pinyin:'qu4'},{text:'是',pinyin:'shi4'},{text:'兒',pinyin:'er2'}],{'[SIL]':0,q:1,v4:2,sh:3,iii4:4,e2:5,rr:6});
 assert.deepEqual(r.phones,['q','v4','sh','iii4','e2','rr']);
});
test('rejects invalid pinyin, missing phone labels and malformed vocabulary',()=>{
 assert.throws(()=>mandarinSyllablesToPhoneSequence([{text:'你',pinyin:'ni'}],vocab),/聲調/);
 assert.throws(()=>mandarinSyllablesToPhoneSequence([{text:'媽',pinyin:'ma1'}],vocab),/不含/);
 assert.throws(()=>mandarinSyllablesToPhoneSequence([{text:'你',pinyin:'ni3'}],{'[SIL]':0,n:3,i3:1}),/連續/);
});
test('DTW aligns phones, character unit and silence with frame timestamps',()=>{
 const r=forcedAlignMandarinLogits({frameLogits:logitsFor(silenceAndMa),frames:8,vocabSize:8,syllables:[{text:'媽',pinyin:'ma3'}],phoneVocabulary:vocab,frameResolutionSeconds:.01,silenceRunThreshold:2});
 assert.deepEqual(r.phoneSegments.map(x=>[x.symbol,x.start,x.end]),[['m',.02,.04],['a3',.04,.06]]);
 assert.deepEqual(r.unitSegments.map(x=>[x.text,x.start,x.end]),[['媽',.02,.06]]);
 assert.equal(r.silenceSegments.length,2);
 assert.equal(r.algorithm,'CHARSIU_STYLE_DTW_NEGATIVE_LOG_POSTERIOR');
});
test('rejects insufficient frames and excessive DTW memory',()=>{
 assert.throws(()=>forcedAlignMandarinLogits({frameLogits:logitsFor(['m']),frames:1,vocabSize:8,syllables:[{text:'媽',pinyin:'ma3'}],phoneVocabulary:vocab}),/不足/);
 assert.throws(()=>forcedAlignMandarinLogits({frameLogits:logitsFor(silenceAndMa),frames:8,vocabSize:8,syllables:[{text:'媽',pinyin:'ma3'}],phoneVocabulary:vocab,maxDpCells:1}),/計算量/);
});
test('G2P text-unit conversion preserves Chinese punctuation boundaries',()=>{
 const g2p={convert:()=>['ni3','，','hao3','！']};
 assert.deepEqual(g2pMandarinTextUnits('你，好！',g2p),[{text:'你',pinyin:'ni3'},{text:'好',pinyin:'hao3'}]);
 assert.throws(()=>g2pMandarinTextUnits('你', {convert:()=>['你']}),/未能/);
});
test('end-to-end wrapper joins injected G2P, DH25 frame scores and DTW',async()=>{
 const fakeModel={async infer(){return {sampleRate:16000,frameResolutionSeconds:.01,frameCount:8,vocabSize:8,frameLogits:logitsFor(silenceAndMa),model:{sha256:'a'.repeat(64)}};}};
 const result=await alignMandarinLyrics({text:'媽',pcm:new Float32Array(1600),g2p:{convert:()=>['ma3']},acousticModel:fakeModel,phoneVocabulary:vocab,sourceAudioSha256:'b'.repeat(64),options:{silenceRunThreshold:2}});
 assert.equal(result.unitSegments[0].text,'媽');assert.equal(result.unitSegments[0].start,.02);assert.equal(result.syllableCount,1);assert.equal(result.sourceAudioSha256,'b'.repeat(64));assert.equal(result.modelSha256,'a'.repeat(64));
});

test('builds exact phone IDs from the ordered DH-25 model vocabulary',()=>{
 const v=createMandarinPhoneVocabulary(['[PAD]','[SIL]','[UNK]','m','a3']);
 assert.deepEqual(v,{'[PAD]':0,'[SIL]':1,'[UNK]':2,m:3,a3:4});
});
test('rejects logits whose class count differs from the phone vocabulary',()=>{
 assert.throws(()=>forcedAlignMandarinLogits({frameLogits:new Float32Array(8*9),frames:8,vocabSize:9,syllables:[{text:'媽',pinyin:'ma3'}],phoneVocabulary:vocab}),/類別數/);
});

test('does not label model hash as source audio hash when audio hash is absent',async()=>{
 const fakeModel={async infer(){return {sampleRate:16000,frameResolutionSeconds:.01,frameCount:8,vocabSize:8,frameLogits:logitsFor(silenceAndMa),model:{sha256:'a'.repeat(64)}};}};
 const result=await alignMandarinLyrics({text:'媽',pcm:new Float32Array(1600),g2p:{convert:()=>['ma3']},acousticModel:fakeModel,phoneVocabulary:vocab});
 assert.equal(result.sourceAudioSha256,null);
 assert.equal(result.modelSha256,'a'.repeat(64));
});
test('rejects malformed source audio SHA-256',async()=>{
 const fakeModel={async infer(){return {sampleRate:16000,frameResolutionSeconds:.01,frameCount:8,vocabSize:8,frameLogits:logitsFor(silenceAndMa),model:{sha256:'a'.repeat(64)}};}};
 await assert.rejects(()=>alignMandarinLyrics({text:'媽',pcm:new Float32Array(1600),g2p:{convert:()=>['ma3']},acousticModel:fakeModel,phoneVocabulary:vocab,sourceAudioSha256:'not-a-hash'}),/sourceAudioSha256/);
});
