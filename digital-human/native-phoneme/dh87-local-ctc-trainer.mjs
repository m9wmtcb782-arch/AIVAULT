#!/usr/bin/env node
/**
 * DH-87: offline CPU CTC training and inference CLI for DH-65 checkpoints.
 * Consumes local DH-90 sample JSON arrays; no network or external packages.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  trainDh65CtcModel, createDh65Checkpoint, verifyDh65Checkpoint,
  inferDh65CtcFrames, decodeDh65Greedy
} from "./dh65-ctc-singing-recognizer.mjs";

const USAGE = `DH-87 local CPU CTC CLI (Node.js 22+)

Train:
  node dh87-local-ctc-trainer.mjs train --samples sample-a.json sample-b.json sample-c.json --out checkpoint.json
    [--epochs 5] [--hidden-size 8] [--learning-rate 0.01] [--l2 0.0001]
    [--model-seed 6501] [--split-seed 6501] [--overwrite]

Verify:
  node dh87-local-ctc-trainer.mjs verify --checkpoint checkpoint.json

Infer:
  node dh87-local-ctc-trainer.mjs infer --checkpoint checkpoint.json --samples sample.json
    [--sample-id sample-001] [--out prediction.json] [--posteriors-out posterior.json] [--overwrite]

Training requires at least three distinct speakers and non-empty train/validation/test speaker splits.
All inputs and outputs stay on this machine.
`;
function assert(ok,message){if(!ok)throw new Error(message)}
function parseArgs(argv){
  const command=argv[0],options={};
  for(let i=1;i<argv.length;i++){
    const key=argv[i];
    assert(key.startsWith("--"),"Unexpected argument: "+key);
    assert(!Object.hasOwn(options,key),"Duplicate option: "+key);
    if(key==="--overwrite"){options[key]=true;continue;}
    if(key==="--samples"){
      const files=[];
      while(i+1<argv.length&&!argv[i+1].startsWith("--"))files.push(argv[++i]);
      assert(files.length>0,"At least one file is required after --samples");
      options[key]=files;continue;
    }
    const value=argv[++i];
    assert(value&&!value.startsWith("--"),"Missing value for "+key);
    options[key]=value;
  }
  return{command,options};
}
function rejectUnknown(options,allowed){for(const key of Object.keys(options))assert(allowed.includes(key),"Unsupported option: "+key)}
function required(options,key){assert(typeof options[key]==="string"&&options[key].trim(),"Required option missing: "+key);return options[key]}
function numeric(options,key,fallback){if(options[key]===undefined)return fallback;const value=Number(options[key]);assert(Number.isFinite(value),"Invalid numeric option: "+key);return value}
async function readSamples(paths){
  const all=[];
  for(const file of paths){
    let parsed;
    try{parsed=JSON.parse(await readFile(file,"utf8"))}
    catch(error){throw new Error("Cannot parse sample file "+file+": "+error.message)}
    const samples=Array.isArray(parsed)?parsed:Array.isArray(parsed?.samples)?parsed.samples:parsed&&typeof parsed==="object"?[parsed]:null;
    assert(Array.isArray(samples)&&samples.length>0,"SAMPLE_FILE_EMPTY_OR_INVALID: "+file);
    all.push(...samples);
  }
  const ids=new Set();
  for(const sample of all){
    assert(typeof sample?.sampleId==="string"&&sample.sampleId.trim(),"SAMPLE_ID_REQUIRED");
    assert(!ids.has(sample.sampleId),"SAMPLE_ID_DUPLICATE_ACROSS_FILES");
    ids.add(sample.sampleId);
  }
  return all;
}
async function saveJson(path,value,overwrite=false,inputPaths=[]){
  const output=resolve(path);
  assert(!inputPaths.map(file=>resolve(file)).includes(output),"Output path must not overwrite an input file");
  try{await writeFile(output,JSON.stringify(value,null,2)+"\n",{encoding:"utf8",flag:overwrite?"w":"wx"})}
  catch(error){if(error.code==="EEXIST")throw new Error("Output already exists; use --overwrite only if replacement is intended");throw error}
  return output;
}
async function train(options){
  rejectUnknown(options,["--samples","--out","--epochs","--hidden-size","--learning-rate","--l2","--model-seed","--split-seed","--overwrite"]);
  assert(Array.isArray(options["--samples"]),"Required option missing: --samples");
  const out=required(options,"--out"),samples=await readSamples(options["--samples"]);
  const modelOptions={
    epochs:numeric(options,"--epochs",5),
    hiddenSize:numeric(options,"--hidden-size",8),
    learningRate:numeric(options,"--learning-rate",0.01),
    l2:numeric(options,"--l2",0.0001),
    seed:numeric(options,"--model-seed",6501),
    split:{seed:numeric(options,"--split-seed",6501)}
  };
  const result=trainDh65CtcModel(samples,modelOptions);
  const checkpoint=await createDh65Checkpoint(result);
  const output=await saveJson(out,checkpoint,options["--overwrite"]===true,options["--samples"]);
  return{
    status:"CPU_CTC_CHECKPOINT_CREATED",output,checkpointSha256:checkpoint.checkpointSha256,
    sampleCount:samples.length,speakerCount:result.splitManifest.speakers.train.length+
      result.splitManifest.speakers.validation.length+result.splitManifest.speakers.test.length,
    splitManifest:result.splitManifest,metrics:result.metrics,
    modelTraining:true,modelInference:true,deployment:false,
    warning:"Metrics from synthetic or tiny corpora are not recognition-accuracy evidence. Evaluate on held-out singers."
  };
}
async function loadVerifiedCheckpoint(file){
  let checkpoint;
  try{checkpoint=JSON.parse(await readFile(file,"utf8"))}
  catch(error){throw new Error("Cannot parse checkpoint "+file+": "+error.message)}
  const verification=await verifyDh65Checkpoint(checkpoint);
  assert(verification.valid,"CHECKPOINT_SHA256_MISMATCH");
  return checkpoint;
}
async function verify(options){
  rejectUnknown(options,["--checkpoint"]);
  const file=required(options,"--checkpoint"),checkpoint=await loadVerifiedCheckpoint(file);
  return{status:"CHECKPOINT_VERIFIED",file:resolve(file),checkpointSha256:checkpoint.checkpointSha256,
    architecture:checkpoint.model.architecture,inputDim:checkpoint.model.inputDim,
    hiddenSize:checkpoint.model.hiddenSize,phoneCount:checkpoint.model.phoneInventory.length};
}
async function infer(options){
  rejectUnknown(options,["--checkpoint","--samples","--sample-id","--out","--posteriors-out","--overwrite"]);
  const checkpointPath=required(options,"--checkpoint");
  assert(Array.isArray(options["--samples"])&&options["--samples"].length===1,
    "Infer requires exactly one --samples JSON file");
  const samplePath=options["--samples"][0],checkpoint=await loadVerifiedCheckpoint(checkpointPath);
  const samples=await readSamples([samplePath]);
  const sampleId=options["--sample-id"];
  const sample=sampleId?samples.find(item=>item.sampleId===sampleId):samples[0];
  assert(sample,"SAMPLE_ID_NOT_FOUND");
  const posterior=inferDh65CtcFrames(sample.frames.map(frame=>frame.features),checkpoint.model);
  const predictedPhones=decodeDh65Greedy(posterior,checkpoint.model.phoneInventory);
  const result={
    status:"PHONE_SEQUENCE_INFERRED",sampleId:sample.sampleId,speakerId:sample.speakerId,
    frameCount:sample.frames.length,predictedPhones,
    modelArchitecture:checkpoint.model.architecture,
    warning:"Greedy CTC output only: no lyric text, phoneme timestamps, singing alignment, or lip-sync video."
  };
  if(options["--out"]&&options["--posteriors-out"])
    assert(resolve(options["--out"])!==resolve(options["--posteriors-out"]),"Prediction and posterior output paths must differ");
  if(options["--posteriors-out"]){
    const posteriorDocument={
      schema:"DH87_CTC_POSTERIOR_FRAMES_V1",
      sampleId:sample.sampleId,speakerId:sample.speakerId,
      sourceAudioSha256:sample.sourceAudioSha256,
      featureSpec:checkpoint.model.featureSpec,
      frameHopSeconds:checkpoint.model.featureSpec.hopLength/checkpoint.model.featureSpec.sampleRate,
      segmentStartSeconds:sample.segmentStartSeconds??0,
      segmentEndSeconds:sample.segmentEndSeconds??null,
      blankId:checkpoint.model.blankId,
      phoneInventory:checkpoint.model.phoneInventory,
      targetPhones:sample.targetPhones,
      ctcPosteriorFrames:posterior,
      phonePosteriorFrames:posterior.map(row=>row.slice(1)),
      predictedPhones,
      status:"CANDIDATE_REQUIRES_HUMAN_REVIEW",
      limitation:"Phone posterior rows exclude the CTC blank class; this export does not add silence states or phoneme timestamps."
    };
    result.posteriorOutput=await saveJson(options["--posteriors-out"],posteriorDocument,options["--overwrite"]===true,[checkpointPath,samplePath]);
  }
  if(options["--out"]){
    result.output=await saveJson(options["--out"],result,options["--overwrite"]===true,[checkpointPath,samplePath,options["--posteriors-out"]].filter(Boolean));
  }else assert(options["--overwrite"]!==true||options["--posteriors-out"],"--overwrite requires an output file");
  return result;
}
async function main(){
  const{command,options}=parseArgs(process.argv.slice(2));
  if(!command||command==="help"||command==="--help"){process.stdout.write(USAGE);return}
  let result;
  if(command==="train")result=await train(options);
  else if(command==="verify")result=await verify(options);
  else if(command==="infer")result=await infer(options);
  else throw new Error("Unknown command: "+command+"\n"+USAGE);
  process.stdout.write(JSON.stringify(result,null,2)+"\n");
}
main().catch(error=>{process.stderr.write(JSON.stringify({error:error.message})+"\n");process.exitCode=1});
