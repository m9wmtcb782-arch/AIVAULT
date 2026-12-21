import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CLI=fileURLToPath(new URL("./dh89-annotation-to-duration-pipeline.mjs",import.meta.url));
const inventory=["a","m"];
function featureSample(index){
  const hash=String(index+1).repeat(64);
  return{
    schemaVersion:"1.0.0",sampleId:"feature-"+index,speakerId:"singer-"+index,
    sourceAudioSha256:hash,rightsGate:"PASSED_DECLARATIONS_ONLY",
    annotationGate:"APPROVED_HUMAN_ANNOTATION",modelTraining:false,audioUploaded:false,
    featureSpec:{type:"LOG_MEL",dimension:80,melBins:80,sampleRate:16000,frameLength:400,hopLength:160,
      fftSize:1024,preEmphasis:0.97,window:"HAMMING",melScale:"HTK",fMin:20,fMax:7600,
      logFloor:1e-10,contract:"AIVAULT_DH86_LOG_MEL_16K_V1"},
    phoneInventory:inventory,targetPhones:["a","m"],segmentStartSeconds:0,segmentEndSeconds:1,
    frames:Array.from({length:98},(_,i)=>({features:Array.from({length:80},(_,j)=>Math.sin((i+1)*(j+1)*0.001))}))
  };
}
function annotation(features,overrides={}){
  return{
    schemaVersion:"1.0.0",sampleId:"annotation-"+features.sampleId,
    audio:{sha256:features.sourceAudioSha256,durationMs:1000,sampleRateHz:16000,channels:1,container:"wav"},
    recording:{speakerId:features.speakerId,mode:"singing",language:"zh-Hant"},
    annotation:{
      status:"approved",
      provenance:{annotatorId:"annotator-01",annotatedOn:"2026-12-20",reviewerId:"reviewer-01",reviewedOn:"2026-12-21"},
      units:[
        {unitId:"u1",startMs:0,endMs:500,text:"啊",phone:"a",tone:3,confidence:1,kind:"phoneme"},
        {unitId:"u2",startMs:500,endMs:1000,text:"嗯",phone:"m",tone:3,confidence:1,kind:"phoneme"}
      ],
      ...overrides
    }
  };
}
const rights={basis:"explicit_consent",evidenceRef:"consent-record-01",usageScope:"AIVAULT research model training",consentConfirmed:true};
async function fixture(t){
  const dir=await mkdtemp(join(tmpdir(),"dh89-"));t.after(()=>rm(dir,{recursive:true,force:true}));
  const features=join(dir,"features.json"),annotations=join(dir,"annotations.json"),rightsFile=join(dir,"rights.json"),out=join(dir,"compiled.json");
  const sample=featureSample(0);
  await writeFile(features,JSON.stringify([sample]));
  await writeFile(annotations,JSON.stringify(annotation(sample)));
  await writeFile(rightsFile,JSON.stringify(rights));
  return{dir,features,annotations,rightsFile,out,sample};
}
function run(args,cwd){return spawnSync(process.execPath,[CLI,...args],{cwd,encoding:"utf8"})}
function output(result){assert.equal(result.status,0,result.stderr||result.stdout);return JSON.parse(result.stdout)}
function compileArgs(f){return["compile","--features",f.features,"--annotations",f.annotations,"--rights",f.rightsFile,"--out",f.out]}

test("compiles DH-86 Log-Mel frames with DH-40 approved phone intervals",async t=>{
  const f=await fixture(t),result=output(run(compileArgs(f),f.dir));
  assert.equal(result.status,"DH51_COMPILED_SAMPLE_CREATED");
  assert.equal(result.labelledFrames,98);
  const [sample]=JSON.parse(await readFile(f.out,"utf8"));
  assert.equal(sample.featureSpec.hopMs,10);
  assert.equal(sample.frames[0].target.phone,"a");
  assert.equal(sample.frames.at(-1).target.phone,"m");
  assert.equal(sample.frames[0].timeMs,12.5);
  assert.equal(sample.frames[0].target.phoneId,0);
  assert.equal(sample.frames.at(-1).target.phoneId,1);
  assert.equal(sample.provenance.rightsBasis,"explicit_consent");
});

test("rejects annotation audio hash or speaker mismatches",async t=>{
  const f=await fixture(t);
  const doc=annotation(f.sample);doc.audio.sha256="f".repeat(64);
  await writeFile(f.annotations,JSON.stringify(doc));
  let result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/SOURCE_AUDIO_HASH_MISMATCH/);
  doc.audio.sha256=f.sample.sourceAudioSha256;doc.recording.speakerId="other-singer";
  await writeFile(f.annotations,JSON.stringify(doc));
  result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/SPEAKER_ID_MISMATCH/);
});

test("requires rights evidence and explicit consent declaration",async t=>{
  const f=await fixture(t),bad={...rights,consentConfirmed:false};
  await writeFile(f.rightsFile,JSON.stringify(bad));
  const result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/CONSENT_NOT_CONFIRMED/);
});

test("requires approved human annotation with annotator and reviewer provenance",async t=>{
  const f=await fixture(t),doc=annotation(f.sample);doc.annotation.status="draft";
  await writeFile(f.annotations,JSON.stringify(doc));
  const result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/DH40_ANNOTATION_NOT_APPROVED/);
});

test("rejects a phone sequence that differs from the DH-86 reviewed target sequence",async t=>{
  const f=await fixture(t),doc=annotation(f.sample);
  doc.annotation.units[1].phone="a";
  await writeFile(f.annotations,JSON.stringify(doc));
  const result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/ANNOTATION_PHONE_SEQUENCE_MISMATCH/);
});

test("keeps unlabelled frames out and preserves timestamp gaps for run splitting",async t=>{
  const f=await fixture(t),doc=annotation(f.sample);
  doc.annotation.units=[
    {unitId:"u1",startMs:0,endMs:400,text:"啊",phone:"a",tone:3,confidence:1,kind:"phoneme"},
    {unitId:"u2",startMs:600,endMs:1000,text:"嗯",phone:"m",tone:3,confidence:1,kind:"phoneme"}
  ];
  await writeFile(f.annotations,JSON.stringify(doc));
  const result=output(run(compileArgs(f),f.dir));
  const [sample]=JSON.parse(await readFile(f.out,"utf8"));
  assert.equal(result.labelledFrames,78);
  const gap=sample.frames.findIndex(frame=>frame.target.phone==="m");
  assert.ok(sample.frames[gap].timeMs-sample.frames[gap-1].timeMs>10*1.75);
});

test("rejects overlapping phone intervals",async t=>{
  const f=await fixture(t),doc=annotation(f.sample);
  doc.annotation.units[1].startMs=450;
  await writeFile(f.annotations,JSON.stringify(doc));
  const result=run(compileArgs(f),f.dir);assert.notEqual(result.status,0);assert.match(result.stderr,/PHONE_INTERVAL_OVERLAP_OR_UNSORTED/);
});

test("trains and verifies a DH-51 duration model from three compiled singers",async t=>{
  const f=await fixture(t),compiled=[];
  output(run(compileArgs(f),f.dir));compiled.push(f.out);
  for(let i=1;i<3;i++){
    const sample=featureSample(i),features=join(f.dir,"features-"+i+".json"),ann=join(f.dir,"annotations-"+i+".json"),out=join(f.dir,"compiled-"+i+".json");
    await writeFile(features,JSON.stringify([sample]));await writeFile(ann,JSON.stringify(annotation(sample)));
    output(run(["compile","--features",features,"--annotations",ann,"--rights",f.rightsFile,"--out",out],f.dir));compiled.push(out);
  }
  const model=join(f.dir,"duration-model.json");
  const trained=output(run(["train","--samples",...compiled,"--out",model],f.dir));
  assert.equal(trained.status,"DH51_DURATION_MODEL_TRAINED");
  assert.equal(trained.speakerCount,1);
  assert.ok(trained.observedDurationRuns>=2);
  const verified=output(run(["verify","--model",model],f.dir));
  assert.equal(verified.status,"DH51_DURATION_CHECKPOINT_VERIFIED");
  const durationModel=JSON.parse(await readFile(model,"utf8"));
  assert.equal(durationModel.architecture,"AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1");
  assert.equal(durationModel.statistics.length,2);
});

test("rejects duration-model training with fewer than three speakers",async t=>{
  const f=await fixture(t),compiled=[];
  for(let i=0;i<3;i++){
    const sample=featureSample(i);sample.speakerId=i===2?"singer-0":"singer-"+i;
    const features=join(f.dir,"f"+i+".json"),ann=join(f.dir,"a"+i+".json"),out=join(f.dir,"c"+i+".json");
    const doc=annotation(sample);doc.recording.speakerId=sample.speakerId;
    await writeFile(features,JSON.stringify([sample]));await writeFile(ann,JSON.stringify(doc));
    output(run(["compile","--features",features,"--annotations",ann,"--rights",f.rightsFile,"--out",out],f.dir));compiled.push(out);
  }
  const result=run(["train","--samples",...compiled,"--out",join(f.dir,"model.json")],f.dir);
  assert.notEqual(result.status,0);assert.match(result.stderr,/AT_LEAST_THREE_DISTINCT_SPEAKERS_REQUIRED/);
});

test("rejects missing feature frames and mismatched Mel dimensions",async t=>{
  const f=await fixture(t),sample=featureSample(0);
  sample.frames=[];
  await writeFile(f.features,JSON.stringify([sample]));
  let result=run(compileArgs(f),f.dir);
  assert.notEqual(result.status,0);assert.match(result.stderr,/DH86_FEATURE_FRAMES_REQUIRED/);
  sample.frames=featureSample(0).frames;sample.featureSpec.melBins=79;
  await writeFile(f.features,JSON.stringify([sample]));
  result=run(compileArgs(f),f.dir);
  assert.notEqual(result.status,0);assert.match(result.stderr,/DH86_MEL_DIMENSION_MISMATCH/);
});

test("refuses to overwrite compiled samples or duration models by default",async t=>{
  const f=await fixture(t);await writeFile(f.out,"keep");
  const result=run(compileArgs(f),f.dir);
  assert.notEqual(result.status,0);assert.match(result.stderr,/Output already exists/);
  assert.equal(await readFile(f.out,"utf8"),"keep");
});

test("rejects a duration checkpoint whose integrity hash was modified",async t=>{
  const f=await fixture(t),compiled=[];
  output(run(compileArgs(f),f.dir));compiled.push(f.out);
  for(let i=1;i<3;i++){
    const sample=featureSample(i),features=join(f.dir,"f"+i+".json"),ann=join(f.dir,"a"+i+".json"),out=join(f.dir,"c"+i+".json");
    await writeFile(features,JSON.stringify([sample]));await writeFile(ann,JSON.stringify(annotation(sample)));
    output(run(["compile","--features",features,"--annotations",ann,"--rights",f.rightsFile,"--out",out],f.dir));compiled.push(out);
  }
  const model=join(f.dir,"duration.json");output(run(["train","--samples",...compiled,"--out",model],f.dir));
  const damaged=JSON.parse(await readFile(model,"utf8"));damaged.checkpointSha256="f".repeat(64);
  await writeFile(model,JSON.stringify(damaged));
  const result=run(["verify","--model",model],f.dir);
  assert.notEqual(result.status,0);assert.match(result.stderr,/DH89_CHECKPOINT_HASH_MISMATCH/);
});
