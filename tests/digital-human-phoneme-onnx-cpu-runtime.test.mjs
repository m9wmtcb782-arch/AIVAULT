import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePhonemeModelManifest, downloadVerifiedPhonemeModel, createPhonemeOnnxCpuAdapter } from '../digital-human/phoneme-onnx-cpu-runtime.mjs';

const hash='a'.repeat(64);
function manifest(overrides={}){return {schema:'aivault-phoneme-model-v1',modelId:'test-phoneme',version:'0.1.0',task:'mandarin-phoneme',artifactUrl:'https://models.example.org/phoneme.onnx',artifactSha256:hash,maxBytes:1024*1024,inputName:'features',outputName:'logits',nMels:40,labels:['sil','a','i'],...overrides};}
test('validates explicit model manifest and immutable label inventory',()=>{
 const m=validatePhonemeModelManifest(manifest());
 assert.equal(m.modelId,'test-phoneme');
 assert.equal(m.labels.length,3);
 assert.ok(Object.isFrozen(m.labels));
});
test('rejects missing hash, insecure URL, duplicate labels and invalid task',()=>{
 assert.throws(()=>validatePhonemeModelManifest(manifest({artifactSha256:''})),/SHA-256/);
 assert.throws(()=>validatePhonemeModelManifest(manifest({artifactUrl:'http://models.example.org/a.onnx'})),/HTTPS/);
 assert.throws(()=>validatePhonemeModelManifest(manifest({labels:['sil','a','a']})),/不重複/);
 assert.throws(()=>validatePhonemeModelManifest(manifest({task:'guess'})),/task/);
});
test('downloads model only when byte digest matches manifest',async()=>{
 const result=await downloadVerifiedPhonemeModel(manifest(),{fetchImpl:async()=>({ok:true,headers:{get:()=> '3'},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}),digest:async()=>hash});
 assert.equal(result.byteLength,3);
 assert.equal(result.sha256,hash);
});
test('rejects model checksum mismatch and oversized response',async()=>{
 await assert.rejects(()=>downloadVerifiedPhonemeModel(manifest(),{fetchImpl:async()=>({ok:true,headers:{get:()=> '3'},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}),digest:async()=> 'b'.repeat(64)}),/SHA-256/);
 await assert.rejects(()=>downloadVerifiedPhonemeModel(manifest({maxBytes:2}),{fetchImpl:async()=>({ok:true,headers:{get:()=> '3'},arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}),digest:async()=>hash}),/Content-Length/);
});
test('creates WASM ONNX adapter, checks output shape and emits timestamped phonemes',async()=>{
 let released=false,createOptions;
 const ort={Tensor:class{constructor(type,data,dims){this.type=type;this.data=data;this.dims=dims;}},InferenceSession:{async create(bytes,options){createOptions=options;return {inputNames:['features'],outputNames:['logits'],async run(inputs){const frames=inputs.features.dims[1],logits=new Float32Array(frames*3);for(let i=0;i<frames;i++)logits[i*3+1]=6;return {logits:{data:logits,dims:[1,frames,3]}};},async release(){released=true;}};}}};
 const bytes=new Uint8Array([1,2,3]);
 const model=await createPhonemeOnnxCpuAdapter({manifest:manifest(),ort,verifiedModel:{bytes,sha256:hash}});
 const features={version:'aivault-logmel-features-v1',features:new Float32Array(80),shape:[2,40],frameCount:2,frames:[{startSeconds:0,endSeconds:.025},{startSeconds:.01,endSeconds:.035}]};
 const result=await model.recognize(features);
 assert.equal(result.recognitionStatus,'MODEL_INFERENCE_EXECUTED');
 assert.equal(result.phonemes[0].symbol,'a');
 assert.deepEqual(createOptions.executionProviders,['wasm']);
 await model.release();assert.equal(released,true);
});
test('rejects output tensor with unexpected dimensions',async()=>{
 const ort={Tensor:class{constructor(type,data,dims){this.data=data;this.dims=dims;}},InferenceSession:{async create(){return {inputNames:['features'],outputNames:['logits'],async run(){return {logits:{data:new Float32Array(3),dims:[3]}};}};}}};
 const model=await createPhonemeOnnxCpuAdapter({manifest:manifest(),ort,verifiedModel:{bytes:new Uint8Array([1]),sha256:hash}});
 const features={version:'aivault-logmel-features-v1',features:new Float32Array(40),shape:[1,40],frameCount:1,frames:[{startSeconds:0,endSeconds:.025}]};
 await assert.rejects(()=>model.recognize(features),/輸出必須符合/);
});
