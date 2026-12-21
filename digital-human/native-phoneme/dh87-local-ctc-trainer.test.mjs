import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { verifyDh65Checkpoint } from "./dh65-ctc-singing-recognizer.mjs";

const CLI=fileURLToPath(new URL("./dh87-local-ctc-trainer.mjs",import.meta.url));
const FEATURE_SPEC={
  type:"LOG_MEL",dimension:80,melBins:80,sampleRate:16000,frameLength:400,hopLength:160,
  fftSize:1024,preEmphasis:0.97,window:"HAMMING",melScale:"HTK",fMin:20,fMax:7600,
  logFloor:1e-10,contract:"AIVAULT_DH90_LOG_MEL_16K_V1"
};
function sample(index){
  return{
    schemaVersion:"1.0.0",sampleId:"sample-"+index,speakerId:"singer-"+index,
    sourceAudioSha256:String(index+1).repeat(64),rightsGate:"PASSED_DECLARATIONS_ONLY",
    annotationGate:"APPROVED_HUMAN_ANNOTATION",modelTraining:false,audioUploaded:false,
    featureSpec:FEATURE_SPEC,phoneInventory:["a","m"],targetPhones:["a"],
    frames:Array.from({length:5},(_,t)=>({features:Array.from({length:80},(_,j)=>Math.sin((t+1)*(j+1+index)*0.01))}))
  };
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),"dh87-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const files=[];
  for(let i=0;i<3;i++){const file=join(dir,"sample-"+i+".json");await writeFile(file,JSON.stringify([sample(i)]));files.push(file)}
  return{dir,files,out:join(dir,"checkpoint.json")};
}
function run(args,cwd){return spawnSync(process.execPath,[CLI,...args],{cwd,encoding:"utf8"})}
function output(result){assert.equal(result.status,0,result.stderr||result.stdout);return JSON.parse(result.stdout)}
function trainArgs(f){return["train","--samples",...f.files,"--out",f.out,"--epochs","1","--hidden-size","4","--model-seed","7","--split-seed","9"]}

test("trains CPU CTC checkpoint from three DH-90-compatible singer samples",async t=>{
  const f=await fixture(t);
  const result=output(run(trainArgs(f),f.dir));
  assert.equal(result.status,"CPU_CTC_CHECKPOINT_CREATED");
  assert.equal(result.sampleCount,3);
  assert.equal(result.speakerCount,3);
  assert.equal(result.splitManifest.seed,9);
  const checkpoint=JSON.parse(await readFile(f.out,"utf8"));
  assert.equal((await verifyDh65Checkpoint(checkpoint)).valid,true);
  assert.equal(checkpoint.model.inputDim,80);
  assert.equal(checkpoint.modelTraining,undefined);
});

test("uses conservative CPU defaults when no training sizes are supplied",async t=>{
  const f=await fixture(t);
  output(run(["train","--samples",...f.files,"--out",f.out],f.dir));
  const checkpoint=JSON.parse(await readFile(f.out,"utf8"));
  assert.equal(checkpoint.model.hiddenSize,8);
  assert.equal((await verifyDh65Checkpoint(checkpoint)).valid,true);
});

test("verifies an exported checkpoint from the CLI",async t=>{
  const f=await fixture(t);output(run(trainArgs(f),f.dir));
  const result=output(run(["verify","--checkpoint",f.out],f.dir));
  assert.equal(result.status,"CHECKPOINT_VERIFIED");
  assert.equal(result.inputDim,80);
});

test("rejects training with fewer than three distinct singers",async t=>{
  const f=await fixture(t);
  const two=join(f.dir,"two-singers.json");
  await writeFile(two,JSON.stringify([sample(0),sample(1),{...sample(2),speakerId:"singer-0"}]));
  const result=run(["train","--samples",two,"--out",f.out,"--epochs","1","--hidden-size","4"],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/AT_LEAST_THREE_DISTINCT_SPEAKERS_REQUIRED/);
});

test("refuses to overwrite checkpoint unless explicitly requested",async t=>{
  const f=await fixture(t);await writeFile(f.out,"keep");
  const result=run(trainArgs(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Output already exists/);
  assert.equal(await readFile(f.out,"utf8"),"keep");
});

test("allows explicit checkpoint replacement",async t=>{
  const f=await fixture(t);await writeFile(f.out,"old");
  const result=output(run([...trainArgs(f),"--overwrite"],f.dir));
  assert.equal(result.status,"CPU_CTC_CHECKPOINT_CREATED");
  assert.equal((await verifyDh65Checkpoint(JSON.parse(await readFile(f.out,"utf8")))).valid,true);
});

test("blocks checkpoint output from overwriting a sample input",async t=>{
  const f=await fixture(t);
  const args=["train","--samples",...f.files,"--out",f.files[0],"--epochs","1","--hidden-size","4","--overwrite"];
  const result=run(args,f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/must not overwrite an input/);
  assert.ok(Array.isArray(JSON.parse(await readFile(f.files[0],"utf8"))));
});

test("runs CPU phone inference from a verified checkpoint",async t=>{
  const f=await fixture(t);output(run(trainArgs(f),f.dir));
  const prediction=join(f.dir,"prediction.json"),posteriorFile=join(f.dir,"posterior.json");
  const result=output(run(["infer","--checkpoint",f.out,"--samples",f.files[0],"--out",prediction,"--posteriors-out",posteriorFile],f.dir));
  assert.equal(result.status,"PHONE_SEQUENCE_INFERRED");
  assert.equal(result.frameCount,5);
  assert.ok(Array.isArray(result.predictedPhones));
  assert.ok(result.warning.includes("no lyric text"));
  assert.equal(JSON.parse(await readFile(prediction,"utf8")).sampleId,"sample-0");
  const posterior=JSON.parse(await readFile(posteriorFile,"utf8"));
  assert.equal(posterior.schema,"DH87_CTC_POSTERIOR_FRAMES_V1");
  assert.equal(posterior.frameHopSeconds,0.01);
  assert.equal(posterior.ctcPosteriorFrames.length,5);
  assert.equal(posterior.ctcPosteriorFrames[0].length,3);
  assert.equal(posterior.phonePosteriorFrames[0].length,2);
  assert.equal(posterior.status,"CANDIDATE_REQUIRES_HUMAN_REVIEW");
});

test("rejects identical prediction and posterior output paths",async t=>{
  const f=await fixture(t);output(run(trainArgs(f),f.dir));
  const same=join(f.dir,"same.json");
  const result=run(["infer","--checkpoint",f.out,"--samples",f.files[0],"--out",same,"--posteriors-out",same],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/output paths must differ/);
});

test("rejects corrupted checkpoint and malformed sample files",async t=>{
  const f=await fixture(t);output(run(trainArgs(f),f.dir));
  const checkpoint=JSON.parse(await readFile(f.out,"utf8"));checkpoint.checkpointSha256="f".repeat(64);
  const corrupt=join(f.dir,"corrupt.json");await writeFile(corrupt,JSON.stringify(checkpoint));
  const verify=run(["verify","--checkpoint",corrupt],f.dir);
  assert.notEqual(verify.status,0);
  const bad=join(f.dir,"bad-sample.json");await writeFile(bad,"{bad");
  const train=run(["train","--samples",bad,"--out",join(f.dir,"bad-checkpoint.json")],f.dir);
  assert.notEqual(train.status,0);
});

test("rejects duplicate sample IDs across input files",async t=>{
  const f=await fixture(t);
  const duplicate=join(f.dir,"duplicate.json");await writeFile(duplicate,JSON.stringify([sample(0)]));
  const result=run(["train","--samples",f.files[0],f.files[1],duplicate,"--out",f.out,"--epochs","1","--hidden-size","4"],f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/SAMPLE_ID_DUPLICATE_ACROSS_FILES/);
});
