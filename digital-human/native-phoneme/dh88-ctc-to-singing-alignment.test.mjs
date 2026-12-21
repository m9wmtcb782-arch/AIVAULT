import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI=fileURLToPath(new URL("./dh88-ctc-to-singing-alignment.mjs",import.meta.url));
const inventory=["sil","m","a","n"],HASH="a".repeat(64);
function posterior(overrides={}){
  const path=[0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3];
  const rows=path.map(expected=>inventory.map((_,i)=>i===expected?0.94:0.02));
  return{
    schema:"DH87_CTC_POSTERIOR_FRAMES_V1",sampleId:"sample-01",speakerId:"singer-01",
    sourceAudioSha256:HASH,featureSpec:{type:"LOG_MEL",dimension:80},
    frameHopSeconds:0.01,segmentStartSeconds:2.5,segmentEndSeconds:2.66,
    blankId:0,phoneInventory:inventory,targetPhones:inventory.slice(),
    ctcPosteriorFrames:rows.map(row=>[0.1,...row]),
    phonePosteriorFrames:rows,status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",
    ...overrides
  };
}
function durationModel(phoneInventory=inventory){
  return{
    architecture:"AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1",
    phoneInventory:phoneInventory.slice(),
    statistics:phoneInventory.map((phone,phoneId)=>({
      phoneId,phone,meanLogSeconds:Math.log(0.04),varianceLogSeconds:0.15,unseen:false
    }))
  };
}
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),"dh88-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const p=join(dir,"posterior.json"),d=join(dir,"duration.json"),out=join(dir,"alignment.json");
  await writeFile(p,JSON.stringify(posterior()));
  await writeFile(d,JSON.stringify(durationModel()));
  return{dir,p,d,out};
}
function run(args,cwd){return spawnSync(process.execPath,[CLI,...args],{cwd,encoding:"utf8"})}
function output(result){assert.equal(result.status,0,result.stderr||result.stdout);return JSON.parse(result.stdout)}
function args(f){return["align","--posterior",f.p,"--duration-model",f.d,"--out",f.out]}

test("aligns DH-87 phone posterior frames using a matching DH-51 duration model",async t=>{
  const f=await fixture(t),result=output(run(args(f),f.dir));
  assert.equal(result.status,"ALIGNMENT_CANDIDATE_CREATED");
  assert.equal(result.phonemeCount,4);
  assert.equal(result.frameCount,16);
  assert.equal(result.durationMs,160);
  assert.equal(result.alignmentStatus,"candidate_requires_human_review");
  assert.equal(result.humanReviewRequired,true);
  const alignment=JSON.parse(await readFile(f.out,"utf8"));
  assert.equal(alignment.phonemes[0].startFrame,0);
  assert.equal(alignment.phonemes[0].sourceStartMs,2500);
  assert.equal(alignment.phonemes.at(-1).sourceEndMs,2660);
  assert.equal(alignment.phonemes.at(-1).endFrame,16);
  for(let i=1;i<alignment.phonemes.length;i++)assert.equal(alignment.phonemes[i-1].endFrame,alignment.phonemes[i].startFrame);
});

test("rejects a DH-51 duration model with a different phone inventory order",async t=>{
  const f=await fixture(t);
  await writeFile(f.d,JSON.stringify(durationModel(["m","sil","a","n"])));
  const result=run(args(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/PHONE_INVENTORY_MISMATCH/);
});

test("rejects an unsupported posterior envelope",async t=>{
  const f=await fixture(t);
  await writeFile(f.p,JSON.stringify({...posterior(),schema:"OTHER"}));
  const result=run(args(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/DH87_POSTERIOR_SCHEMA_REQUIRED/);
});

test("refuses to overwrite an existing alignment unless explicitly requested",async t=>{
  const f=await fixture(t);await writeFile(f.out,"keep");
  const result=run(args(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/Output already exists/);
  assert.equal(await readFile(f.out,"utf8"),"keep");
});

test("allows explicit overwrite and still emits a review-required candidate",async t=>{
  const f=await fixture(t);await writeFile(f.out,"old");
  const result=output(run([...args(f),"--overwrite"],f.dir));
  assert.equal(result.status,"ALIGNMENT_CANDIDATE_CREATED");
  assert.equal(JSON.parse(await readFile(f.out,"utf8")).humanReviewRequired,true);
});

test("blocks output from overwriting posterior or duration input",async t=>{
  const f=await fixture(t);
  const samePosterior=run(["align","--posterior",f.p,"--duration-model",f.d,"--out",f.p,"--overwrite"],f.dir);
  assert.notEqual(samePosterior.status,0);
  assert.match(samePosterior.stderr,/must not overwrite an input/);
  const sameDuration=run(["align","--posterior",f.p,"--duration-model",f.d,"--out",f.d,"--overwrite"],f.dir);
  assert.notEqual(sameDuration.status,0);
});

test("enforces the DH-63 bounded CPU search budget",async t=>{
  const f=await fixture(t);
  const longInventory=["sil","m","a","n"];
  const long=posterior({
    targetPhones:Array.from({length:240},()=>"a"),
    phonePosteriorFrames:Array.from({length:1200},()=>[0.25,0.25,0.25,0.25]),
    phoneInventory:longInventory
  });
  await writeFile(f.p,JSON.stringify(long));
  const result=run(args(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/ALIGNMENT_COMPUTE_BUDGET_EXCEEDED/);
});

test("rejects an invalid source audio hash",async t=>{
  const f=await fixture(t);
  await writeFile(f.p,JSON.stringify(posterior({sourceAudioSha256:"bad"})));
  const result=run(args(f),f.dir);
  assert.notEqual(result.status,0);
  assert.match(result.stderr,/SOURCE_AUDIO_SHA256_REQUIRED/);
});
