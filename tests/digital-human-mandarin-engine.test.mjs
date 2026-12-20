import test from 'node:test';
import assert from 'node:assert/strict';
import { createAivaultMandarinLyricsEngine } from '../digital-human/mandarin-lyrics-engine.mjs';
import { createMandarinTinyCandidateManifest } from '../digital-human/mandarin-waveform-phoneme-model.mjs';
import { MANDARIN_CHARSiu_PHONE_LABELS } from '../digital-human/mandarin-phone-vocabulary.mjs';

const REV='170526efad0a3ef9b55a9ad4579f73218f9be06c';
const MODEL_SHA='9576125f4d11af4239185502b695ed09629b7825b0115dfe1f2dcf222194c35d';
function convertedFixture(){
 const t=(shape,data)=>({shape,data});
 const weights={
  'embedding.weight':t([6,1],[0,0,0,0,0,0]),
  'lstm.weight_ih_l0':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0':t([4],[0,0,0,0]),'lstm.bias_hh_l0':t([4],[0,0,0,0]),
  'lstm.weight_ih_l0_reverse':t([4,1],[0,0,0,0]),'lstm.weight_hh_l0_reverse':t([4,1],[0,0,0,0]),
  'lstm.bias_ih_l0_reverse':t([4],[0,0,0,0]),'lstm.bias_hh_l0_reverse':t([4],[0,0,0,0]),
  'logit_layer.0.weight':t([1,2],[0,0]),'logit_layer.0.bias':t([1],[0]),
  'logit_layer.2.weight':t([4,1],[0,0,0,0]),'logit_layer.2.bias':t([4],[0,0,0,0])
 };
 const sourceFiles={
  'char2idx.pkl':{gitBlobSha1:'6a13d290353ebcec0950ecd6c5c2d7579177f0d1',bytes:85262,sha256:'a'.repeat(64)},
  'class2idx.pkl':{gitBlobSha1:'336e8a419d8d86e9df33d8780834ecb0818d15de',bytes:14000,sha256:'b'.repeat(64)},
  'digest_cedict.pkl':{gitBlobSha1:'7a5e07fd35f556ab037335d3fd6c32555f66f1d8',bytes:379072,sha256:'c'.repeat(64)},
  'np_ckpt.pkl':{gitBlobSha1:'ea8198781ee8c6dc589720fcd7048729a41def43',bytes:1607180,sha256:'d'.repeat(64)}
 };
 return {
  schemaVersion:1,
  upstream:{repository:'https://github.com/kakaobrain/g2pm',revision:REV,license:'Apache-2.0'},
  sourceFiles,
  assets:{
   charToIndex:{'<UNK>':0,'你':1,'好':2,'行':3,'시':4,'끝':5},
   pronunciationToClass:{ni3:0,hao3:1,hang2:2,xing2:3},
   cedict:{你:['ni3'],好:['hao3'],行:['hang2','xing2']},
   specialTokens:{unk:'<UNK>',bos:'시',eos:'끝'}
  },
  weights
 };
}
function ortWithMandarinTargetPhones(){
 const vocab=Object.fromEntries(MANDARIN_CHARSiu_PHONE_LABELS.map((p,i)=>[p,i]));
 const frames=8,labels=MANDARIN_CHARSiu_PHONE_LABELS.length;
 const data=new Float32Array(frames*labels);
 const set=(frame,phone)=>{data[frame*labels+vocab[phone]]=10;};
 set(0,'[SIL]');set(1,'[SIL]');set(2,'n');set(3,'i3');set(4,'h');set(5,'ao3');set(6,'[SIL]');set(7,'[SIL]');
 let released=false;
 return {
  ort:{
   Tensor:class{constructor(type,data,dims){this.type=type;this.data=data;this.dims=dims;}},
   InferenceSession:{async create(bytes,options){assert.deepEqual(options.executionProviders,['wasm']);return {
    inputNames:['input_values'],outputNames:['logits'],
    inputMetadata:[{name:'input_values',type:'float32',shape:['batch','samples']}],
    outputMetadata:[{name:'logits',type:'float32',shape:['batch','frames','phones']}],
    async run(){return {logits:{data,dims:[1,frames,labels]}};},
    async release(){released=true;}
   };}}
  },
  isReleased:()=>released
 };
}

test('end-to-end engine joins converted G2pM, Charsiu logits and DTW phone alignment',async()=>{
 const fake=ortWithMandarinTargetPhones();
 const engine=await createAivaultMandarinLyricsEngine({
  convertedG2pmAssets:convertedFixture(),
  manifest:createMandarinTinyCandidateManifest(),
  ort:fake.ort,
  verifiedModel:{bytes:new Uint8Array([1]),sha256:MODEL_SHA}
 });
 const pronunciation=engine.pronounce('你好');assert.deepEqual(pronunciation.pronunciations,['ni3','hao3']);
 const result=await engine.align({
  text:'你好',
  pcm:new Float32Array(1600).fill(.2),
  sourceAudioSha256:'e'.repeat(64),
  options:{silenceRunThreshold:2}
 });
 assert.equal(result.alignmentStatus,'FORCED_ALIGNMENT_ESTIMATE_REQUIRES_REVIEW');
 assert.equal(result.g2pProvider,'AIVAULT_G2PM_LYRICS_PROVIDER');
 assert.equal(result.sourceAudioSha256,'e'.repeat(64));
 assert.equal(result.modelSha256,MODEL_SHA);
 assert.equal(result.targetPhoneCount,4);
 assert.equal(result.alignedFrameCount,4);
 assert.deepEqual(result.phoneSegments.map(x=>x.symbol),['n','i3','h','ao3']);
 assert.deepEqual(result.unitSegments.map(x=>x.text),['你','好']);
 assert.equal(engine.metadata.phoneVocabularySize,210);
 await engine.release();
 assert.equal(fake.isReleased(),true);
});

test('decodes a local audio Blob into 16 kHz PCM before forced alignment',async()=>{
 const fake=ortWithMandarinTargetPhones();
 const engine=await createAivaultMandarinLyricsEngine({
  convertedG2pmAssets:convertedFixture(),
  manifest:createMandarinTinyCandidateManifest(),
  ort:fake.ort,
  verifiedModel:{bytes:new Uint8Array([1]),sha256:MODEL_SHA}
 });
 let closed=false;
 const AudioContextFactory=class{
  constructor(){this.state='running';}
  async decodeAudioData(){return {sampleRate:16000,numberOfChannels:1,duration:.1,getChannelData(){return new Float32Array(1600).fill(.1);}};}
  async close(){closed=true;this.state='closed';}
 };
 const blob={size:12,async arrayBuffer(){return new ArrayBuffer(12);}};
 const result=await engine.alignAudioFile({
  text:'你好',blob,decodeOptions:{AudioContextFactory},options:{silenceRunThreshold:2}
 });
 assert.equal(result.audioDecode.decodeEngine,'WEB_AUDIO_DECODE_AUDIO_DATA');
 assert.equal(result.audioDecode.sampleRate,16000);
 assert.equal(result.audioDecode.audioPersisted,false);
 assert.equal(result.audioDecode.sourceChannels,1);
 assert.equal(result.unitSegments.length,2);
 assert.equal(closed,true);
 await engine.release();
});
