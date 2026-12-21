import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { runDh67CtcInference } from "./dh67-ctc-inference-runtime.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
function fixture(){
 const phoneInventory=["a","m"],model={architecture:"AIVAULT_DH66_CTC_FRAME_MLP_V1",inputDim:24,hiddenSize:4,classCount:3,phoneCount:2,blankId:2,
  phoneInventory,featureSpec:{type:"DH49_CONTEXT_LOG_MEL",dimension:24,baseMelBins:8,contextRadius:1,edgeMode:"replicate",frameMs:25,hopMs:10,sampleRate:16000},
  normalization:{mean:new Array(24).fill(0),scale:new Array(24).fill(1)},
  w1:Array.from({length:4},(_,i)=>Array.from({length:24},(_,j)=>(i+1)*(j+1)*.0001)),b1:[.1,.2,.3,.4],
  wOut:[[.2,.1,.1,.1],[.1,.3,.1,.1],[.1,.1,.2,.1]],bOut:[.1,.2,0],trainedEpochs:1};
 const payload={schemaVersion:"1.0.0",model,metrics:{},splitManifest:{},provenance:{realCorpusVerified:false},limitations:[],createdBy:"AIVAULT_DH66_CPU_CTC_TRAINER"};
 return {payload};
}
async function signedCheckpoint(){
 const {payload}=fixture(),bytes=new TextEncoder().encode(JSON.stringify(payload)),hash=await crypto.subtle.digest("SHA-256",bytes);
 return {...payload,checkpointSha256:[...new Uint8Array(hash)].map(v=>v.toString(16).padStart(2,"0")).join(""),integrity:"SHA256_OF_CANONICAL_PAYLOAD"};
}
function spectrum(){return {method:"CPU_STFT_MEL_AUTOCORRELATION",sampleRate:16000,frameMs:25,hopMs:10,melBins:8,durationMs:65,
 frames:Array.from({length:5},(_,i)=>({centerMs:12.5+i*10,mel:new Array(8).fill(i<3?.2:-.2)}))}}
test("verifies DH-66 checkpoint and emits CTC logits and decoded phone candidates",async()=>{
 const r=await runDh67CtcInference({spectrum:spectrum(),checkpoint:await signedCheckpoint(),sourceAudioSha256:"d".repeat(64)});
 assert.equal(r.method,"DH67_DH66_CTC_CPU_INFERENCE");assert.equal(r.logits.length,5);assert.equal(r.logits[0].length,3);
 assert.equal(r.decoded.method,"DH65_CTC_GREEDY_COLLAPSE");assert.equal(r.requiresHumanReview,true);assert.equal(r.status,"REAL_CORPUS_NOT_VERIFIED");
});
test("rejects tampered checkpoint and incompatible DH-42 feature contract",async()=>{
 const cp=await signedCheckpoint();cp.model.bOut[0]+=.2;
 await assert.rejects(()=>runDh67CtcInference({spectrum:spectrum(),checkpoint:cp,sourceAudioSha256:"d".repeat(64)}),/DH67_CHECKPOINT_SHA256_MISMATCH/);
 const validCp=await signedCheckpoint();await assert.rejects(()=>runDh67CtcInference({spectrum:{...spectrum(),melBins:40},checkpoint:validCp,sourceAudioSha256:"d".repeat(64)}),/DH67_DH42_FEATURE_MISMATCH/);
});
