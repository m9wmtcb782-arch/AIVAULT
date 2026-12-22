import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { decodeDh80VerifiedSourceAudioToPcm, trainDh80CtcFromBrowserSourceBytes } from "./dh80-browser-source-audio-decode.mjs";
import { loadDh79Checkpoint } from "./dh79-checkpoint-integrity.mjs";

function manifestFixture() {
  const samples=[];
  for(let speaker=0;speaker<3;speaker++)for(let take=0;take<2;take++){
    samples.push({
      schemaVersion:"1.0.0",sampleId:"browser-"+speaker+"-"+take,
      audio:{sha256:"0".repeat(64),durationMs:250,sampleRateHz:44100,channels:1,container:"wav"},
      rights:{basis:"explicit_consent",evidenceRef:"consent-"+speaker,usageScope:"singing_model_training",consentConfirmed:true},
      recording:{language:"zh-TW",speakerId:"singer-"+speaker,mode:"singing",recordedOn:"2026-12-20"},
      transcript:{text:"測試"},
      annotation:{status:"approved",provenance:{annotatorId:"a",annotatedOn:"2026-12-20",reviewerId:"r",reviewedOn:"2026-12-20"},
        units:[
          {startMs:0,endMs:100,text:"a",phone:"a",tone:1,confidence:1,kind:"phoneme"},
          {startMs:100,endMs:250,text:"b",phone:"b",tone:2,confidence:1,kind:"phoneme"}
        ]}
    });
  }
  return {schemaVersion:"1.0.0",datasetId:"dh80-browser-decode-test",samples};
}
async function sha(bytes){
  const d=await webcrypto.subtle.digest("SHA-256",bytes);
  return [...new Uint8Array(d)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function fixture(){
  const manifest=manifestFixture(),source={};
  for(let i=0;i<manifest.samples.length;i++){
    const bytes=new Uint8Array([0x52,0x49,0x46,0x46,i,0x57,0x41,0x56,0x45]);
    manifest.samples[i].audio.sha256=await sha(bytes);
    source[manifest.samples[i].sampleId]=bytes;
  }
  return {manifest,source};
}
function fakeAudioContext({channels=1,sampleRate=44100}={}){
  let decoded=0,closed=false;
  return {
    get decodedCount(){return decoded;},get closed(){return closed;},
    async decodeAudioData(buffer){
      decoded++;
      assert.ok(buffer instanceof ArrayBuffer);
      const pcm=new Float32Array(sampleRate/4);
      for(let i=0;i<pcm.length;i++)pcm[i]=0.1*Math.sin(2*Math.PI*220*i/sampleRate);
      return {numberOfChannels:channels,sampleRate,duration:0.25,getChannelData:()=>pcm};
    },
    async close(){closed=true;}
  };
}
test("hashes and decodes the exact same source bytes, resampling mono PCM to 16 kHz",async()=>{
  const {manifest,source}=await fixture();
  const context=fakeAudioContext();
  const result=await decodeDh80VerifiedSourceAudioToPcm(manifest,source,{
    cryptoProvider:webcrypto,audioContextFactory:()=>context
  });
  assert.equal(result.decodedSampleCount,6);
  assert.equal(result.pcmDecodeBinding,"SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS");
  assert.equal(result.sourceAudioVerification.independentlyHashed,true);
  assert.equal(result.audioUploaded,false);
  assert.equal(context.decodedCount,6);
  assert.equal(context.closed,true);
  const sample=result.pcmBySampleId[manifest.samples[0].sampleId];
  assert.equal(sample.sampleRate,16000);
  assert.equal(sample.pcm.length,4000);
  assert.equal(sample.sourceAudioSha256,manifest.samples[0].audio.sha256);
});
test("rejects changed source bytes before opening the decoder",async()=>{
  const {manifest,source}=await fixture();
  source[manifest.samples[0].sampleId]=new Uint8Array([1,2,3]);
  let opened=0;
  await assert.rejects(decodeDh80VerifiedSourceAudioToPcm(manifest,source,{
    cryptoProvider:webcrypto,audioContextFactory:()=>{opened++;return fakeAudioContext();}
  }),/DH80_SOURCE_AUDIO_SHA256_MISMATCH/);
  assert.equal(opened,0);
});
test("rejects decoded multichannel audio for a mono-only corpus",async()=>{
  const {manifest,source}=await fixture();
  const context=fakeAudioContext({channels:2});
  await assert.rejects(decodeDh80VerifiedSourceAudioToPcm(manifest,source,{
    cryptoProvider:webcrypto,audioContextFactory:()=>context
  }),/DH80_DECODED_AUDIO_MUST_BE_MONO/);
  assert.equal(context.closed,true);
});
test("browser source-byte path reaches DH78 training only with explicit smoke policy",async()=>{
  const {manifest,source}=await fixture();
  const result=await trainDh80CtcFromBrowserSourceBytes(manifest,source,{
    cryptoProvider:webcrypto,audioContextFactory:()=>fakeAudioContext(),
    epochs:1,hiddenSize:8,seed:23,
    readinessPolicy:{minSpeakersPerPartition:1,minSamplesPerSpeaker:1}
  });
  assert.equal(result.status,"EXPERIMENTAL_TRAINING_COMPLETED");
  assert.equal(result.modelTraining,true);
  assert.equal(result.pcmDecodeBinding,"SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS");
  assert.equal(result.training.provenance.sourceAudioIndependentlyHashed,true);
  assert.equal(result.training.provenance.pcmDecodeBinding,"SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS");
  assert.equal(result.training.provenance.sourceAudioVerification.verifiedSampleCount,6);
  assert.ok(result.checkpoint);
  assert.match(result.checkpoint.payloadSha256,/^[a-f0-9]{64}$/);
  assert.equal(result.checkpoint.trainingEvidenceIntegrityVerified,true);
  assert.equal(result.checkpoint.trainingEvidence.provenance.pcmDecodeBinding,
    "SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS");
  const loaded=await loadDh79Checkpoint(result.checkpoint);
  assert.equal(loaded.integrityVerified,true);
  assert.equal(loaded.trainingEvidenceIntegrityVerified,true);
  assert.equal(loaded.evaluationVerified,false);
  assert.equal(loaded.corpusVerified,false);
  assert.equal(result.realCorpusVerified,false);
});

test("browser source-byte path still blocks three-singer smoke corpus under default readiness",async()=>{
  const {manifest,source}=await fixture();
  const result=await trainDh80CtcFromBrowserSourceBytes(manifest,source,{
    cryptoProvider:webcrypto,audioContextFactory:()=>fakeAudioContext(),
    epochs:1,hiddenSize:8,seed:29
  });
  assert.equal(result.status,"BLOCKED");
  assert.equal(result.modelTraining,false);
  assert.equal(result.training.model,undefined);
  assert.equal(result.checkpoint,null);
  assert.equal(result.pcmDecodeBinding,"SAME_VERIFIED_SOURCE_BYTES_DECODED_IN_PROCESS");
});


test("snapshots caller-owned source bytes before asynchronous hashing and decodes the snapshot", async () => {
  const {manifest,source}=await fixture();
  const sampleId=manifest.samples[0].sampleId;
  const original=source[sampleId].slice();
  let signalStarted, releaseDigest;
  const started=new Promise(resolve=>{signalStarted=resolve;});
  const gate=new Promise(resolve=>{releaseDigest=resolve;});
  let first=true;
  const cryptoProvider={subtle:{digest:async(algorithm,bytes)=>{
    if(first){first=false;signalStarted();await gate;}
    return webcrypto.subtle.digest(algorithm,bytes);
  }}};
  let decodedFirstBytes=null;
  const context={
    async decodeAudioData(buffer){
      if(decodedFirstBytes===null)decodedFirstBytes=new Uint8Array(buffer).slice();
      const pcm=new Float32Array(11025);
      return {numberOfChannels:1,sampleRate:44100,duration:.25,getChannelData:()=>pcm};
    },
    async close(){}
  };
  const pending=decodeDh80VerifiedSourceAudioToPcm(manifest,source,{
    cryptoProvider,audioContextFactory:()=>context
  });
  await started;
  source[sampleId].fill(0xff);
  releaseDigest();
  const result=await pending;
  assert.deepEqual(decodedFirstBytes,original);
  assert.equal(result.sourceAudioVerification.hashesBySampleId[sampleId],manifest.samples[0].audio.sha256);
  assert.equal(result.rawAudioReturned,false);
  assert.equal(Object.hasOwn(result,"sourceAudioSnapshots"),false);
});
