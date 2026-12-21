#!/usr/bin/env node
/**
 * DH-89: compile DH-86 features + DH-40 reviewed phone intervals into DH-51 samples,
 * then train and verify a local log-normal phone-duration model.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import { trainPhoneDurationModel } from "./dh51-phone-duration-model.mjs";

const SHA256=/^[a-f0-9]{64}$/i;
const RIGHTS=new Set(["original_recording","explicit_consent","public_domain","licensed"]);
const USAGE=`DH-89 local phone-duration pipeline (Node.js 22+)

Compile one DH-86 feature sample with one DH-40 approved annotation export:
  node dh89-annotation-to-duration-pipeline.mjs compile \
    --features dh86-sample.json --annotations dh40-annotations.json \
    --rights rights-declaration.json --out dh51-compiled-sample.json

Train DH-51 from compiled samples:
  node dh89-annotation-to-duration-pipeline.mjs train \
    --samples compiled-01.json compiled-02.json compiled-03.json \
    --out dh51-duration-model.json [--split-seed 5101]
    [--min-duration-frames 1] [--max-duration-frames 300]
    [--variance-floor 0.05] [--overwrite]

Verify the duration checkpoint:
  node dh89-annotation-to-duration-pipeline.mjs verify --model dh51-duration-model.json

Training requires at least three distinct speakers and uses only the speaker-disjoint training partition.
`;
function assert(ok,message){if(!ok)throw new Error(message)}
function parseArgs(argv){
  const command=argv[0],options={};
  for(let i=1;i<argv.length;i++){
    const key=argv[i];assert(key.startsWith("--"),"Unexpected argument: "+key);
    assert(!Object.hasOwn(options,key),"Duplicate option: "+key);
    if(key==="--overwrite"){options[key]=true;continue}
    if(key==="--samples"){
      const paths=[];while(i+1<argv.length&&!argv[i+1].startsWith("--"))paths.push(argv[++i]);
      assert(paths.length>0,"At least one file is required after --samples");options[key]=paths;continue;
    }
    const value=argv[++i];assert(value&&!value.startsWith("--"),"Missing value for "+key);options[key]=value;
  }
  return{command,options};
}
function rejectUnknown(options,allowed){for(const key of Object.keys(options))assert(allowed.includes(key),"Unsupported option: "+key)}
function required(options,key){assert(typeof options[key]==="string"&&options[key].trim(),"Required option missing: "+key);return options[key]}
function numeric(options,key,fallback){if(options[key]===undefined)return fallback;const n=Number(options[key]);assert(Number.isFinite(n),"Invalid numeric option: "+key);return n}
async function readJson(file){try{return JSON.parse(await readFile(file,"utf8"))}catch(error){throw new Error("Cannot parse "+file+": "+error.message)}}
function singleFeatureSample(parsed){
  const list=Array.isArray(parsed)?parsed:Array.isArray(parsed?.samples)?parsed.samples:parsed&&typeof parsed==="object"?[parsed]:null;
  assert(Array.isArray(list)&&list.length===1,"DH86_FILE_MUST_CONTAIN_EXACTLY_ONE_SAMPLE");
  return list[0];
}
function validateRights(rights){
  assert(rights&&RIGHTS.has(rights.basis),"RIGHTS_BASIS_INVALID");
  assert(typeof rights.evidenceRef==="string"&&rights.evidenceRef.trim(),"RIGHTS_EVIDENCE_REFERENCE_REQUIRED");
  assert(typeof rights.usageScope==="string"&&rights.usageScope.trim(),"RIGHTS_USAGE_SCOPE_REQUIRED");
  assert(rights.consentConfirmed===true,"CONSENT_NOT_CONFIRMED");
}
function validDate(value){return typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&!Number.isNaN(Date.parse(value+"T00:00:00Z"))}
function compileSample(features,annotation,rights){
  assert(features?.schemaVersion==="1.0.0","DH86_SAMPLE_SCHEMA_INVALID");
  assert(features.rightsGate==="PASSED_DECLARATIONS_ONLY","DH86_RIGHTS_GATE_NOT_PASSED");
  assert(features.annotationGate==="APPROVED_HUMAN_ANNOTATION","DH86_ANNOTATION_GATE_NOT_PASSED");
  assert(features.modelTraining===false&&features.audioUploaded===false,"DH86_SAMPLE_FLAGS_INVALID");
  assert(SHA256.test(features.sourceAudioSha256||""),"DH86_SOURCE_AUDIO_HASH_INVALID");
  assert(annotation&&annotation.schemaVersion==="1.0.0","DH40_ANNOTATION_SCHEMA_INVALID");
  assert(annotation.audio&&SHA256.test(annotation.audio.sha256||""),"DH40_AUDIO_HASH_REQUIRED");
  assert(annotation.audio.sha256.toLowerCase()===features.sourceAudioSha256.toLowerCase(),"SOURCE_AUDIO_HASH_MISMATCH");
  assert(annotation.recording?.speakerId===features.speakerId,"SPEAKER_ID_MISMATCH");
  assert(["singing","mixed"].includes(annotation.recording.mode),"SINGING_ANNOTATION_REQUIRED");
  assert(annotation.annotation?.status==="approved","DH40_ANNOTATION_NOT_APPROVED");
  const provenance=annotation.annotation.provenance;
  assert(typeof provenance?.annotatorId==="string"&&provenance.annotatorId.trim(),"ANNOTATOR_ID_REQUIRED");
  assert(validDate(provenance.annotatedOn),"ANNOTATION_DATE_INVALID");
  assert(typeof provenance.reviewerId==="string"&&provenance.reviewerId.trim()&&validDate(provenance.reviewedOn),"REVIEWER_APPROVAL_REQUIRED");
  assert(Array.isArray(annotation.annotation.units),"DH40_ANNOTATION_UNITS_REQUIRED");
  validateRights(rights);
  const spec=features.featureSpec;
  assert(spec?.type==="LOG_MEL"&&Number.isInteger(spec.dimension)&&spec.dimension>=8,"DH86_FEATURE_SPEC_INVALID");
  assert(Number.isInteger(spec.sampleRate)&&spec.sampleRate>0&&Number.isInteger(spec.hopLength)&&spec.hopLength>0&&
    Number.isInteger(spec.frameLength)&&spec.frameLength>0,"DH86_FRAME_TIMING_INVALID");
  assert(Array.isArray(features.phoneInventory)&&features.phoneInventory.length>=2&&
    new Set(features.phoneInventory).size===features.phoneInventory.length,"DH86_PHONE_INVENTORY_INVALID");
  assert(spec.melBins===undefined||spec.melBins===spec.dimension,"DH86_MEL_DIMENSION_MISMATCH");
  assert(Array.isArray(features.targetPhones)&&features.targetPhones.length>0,"DH86_TARGET_PHONES_REQUIRED");
  assert(Array.isArray(features.frames)&&features.frames.length>0&&features.frames.length<=6000,"DH86_FEATURE_FRAMES_REQUIRED");
  const segmentStart=(features.segmentStartSeconds??0)*1000;
  const segmentEnd=features.segmentEndSeconds*1000;
  assert(Number.isFinite(segmentStart)&&Number.isFinite(segmentEnd)&&segmentEnd>segmentStart,"DH86_SEGMENT_BOUNDS_INVALID");
  assert(Number.isFinite(annotation.audio.durationMs)&&annotation.audio.durationMs>0,"DH40_AUDIO_DURATION_REQUIRED");
  assert(annotation.audio.durationMs>=segmentEnd,"ANNOTATION_AUDIO_DURATION_TOO_SHORT");
  const units=annotation.annotation.units.filter(unit=>unit?.kind==="phoneme");
  assert(units.length>0,"DH40_PHONEME_UNITS_REQUIRED");
  let lastEnd=-1;
  for(const unit of units){
    assert(Number.isFinite(unit.startMs)&&Number.isFinite(unit.endMs)&&unit.startMs>=0&&unit.endMs>unit.startMs&&unit.endMs<=annotation.audio.durationMs,"PHONE_INTERVAL_INVALID");
    assert(unit.startMs>=lastEnd,"PHONE_INTERVAL_OVERLAP_OR_UNSORTED");
    assert(features.phoneInventory.includes(unit.phone),"PHONE_NOT_IN_DH86_INVENTORY");
    assert(Number.isInteger(unit.tone)&&unit.tone>=1&&unit.tone<=5,"PHONE_TONE_INVALID");
    assert(typeof unit.text==="string"&&unit.text.trim(),"PHONE_TEXT_REQUIRED");
    assert(Number.isFinite(unit.confidence)&&unit.confidence>=0&&unit.confidence<=1,"PHONE_CONFIDENCE_INVALID");
    lastEnd=unit.endMs;
  }
  const hopMs=spec.hopLength/spec.sampleRate*1000,frameLengthMs=spec.frameLength/spec.sampleRate*1000;
  const frames=[],observedUnitIndexes=new Set();
  for(let index=0;index<features.frames.length;index++){
    const sourceFrame=features.frames[index];
    assert(Array.isArray(sourceFrame.features)&&sourceFrame.features.length===spec.dimension&&sourceFrame.features.every(Number.isFinite),"DH86_FEATURE_FRAME_INVALID");
    const centerMs=segmentStart+index*hopMs+frameLengthMs/2;
    const matches=units.map((unit,unitIndex)=>({unit,unitIndex})).filter(({unit})=>centerMs>=unit.startMs&&centerMs<unit.endMs);
    assert(matches.length<=1,"MULTIPLE_PHONE_LABELS_AT_FRAME");
    if(!matches.length)continue;
    const {unit,unitIndex}=matches[0],phoneId=features.phoneInventory.indexOf(unit.phone);
    frames.push({
      timeMs:centerMs,features:sourceFrame.features,
      target:{phoneId,phone:unit.phone,tone:unit.tone,annotationUnitIndex:unitIndex}
    });
    observedUnitIndexes.add(unitIndex);
  }
  const observedPhones=[...observedUnitIndexes].sort((a,b)=>a-b).map(index=>units[index].phone);
  assert(JSON.stringify(observedPhones)===JSON.stringify(features.targetPhones),"ANNOTATION_PHONE_SEQUENCE_MISMATCH");
  assert(frames.length>0,"NO_ANNOTATED_FEATURE_FRAMES");
  const featureSpec={...spec,hopMs};
  return{
    schemaVersion:"1.0.0",sampleId:features.sampleId,speakerId:features.speakerId,
    sourceAudioSha256:features.sourceAudioSha256.toLowerCase(),
    rightsGate:"PASSED_DECLARATIONS_ONLY",annotationGate:"APPROVED_HUMAN_ANNOTATION",
    modelTraining:false,audioUploaded:false,featureSpec,
    phoneInventory:features.phoneInventory.slice(),frames,
    provenance:{
      featureSampleId:features.sampleId,annotationSampleId:annotation.sampleId,
      annotatorId:provenance.annotatorId,annotatedOn:provenance.annotatedOn,
      reviewerId:provenance.reviewerId,reviewedOn:provenance.reviewedOn,
      rightsBasis:rights.basis,rightsEvidenceRef:rights.evidenceRef,
      usageScope:rights.usageScope,consentConfirmed:true,
      sourceTimelineStartMs:segmentStart,sourceTimelineEndMs:segmentEnd,
      labelledFrameCount:frames.length,unlabelledFrameCount:features.frames.length-frames.length
    }
  };
}
async function saveJson(file,value,overwrite,inputs){
  const output=resolve(file);assert(!inputs.map(item=>resolve(item)).includes(output),"Output path must not overwrite an input file");
  try{await writeFile(output,JSON.stringify(value,null,2)+"\n",{encoding:"utf8",flag:overwrite?"w":"wx"})}
  catch(error){if(error.code==="EEXIST")throw new Error("Output already exists; use --overwrite only if replacement is intended");throw error}
  return output;
}
async function compile(options){
  rejectUnknown(options,["--features","--annotations","--rights","--out","--overwrite"]);
  const featurePath=required(options,"--features"),annotationPath=required(options,"--annotations"),rightsPath=required(options,"--rights"),out=required(options,"--out");
  const [featureDoc,annotation,rights]=await Promise.all([readJson(featurePath),readJson(annotationPath),readJson(rightsPath)]);
  const sample=compileSample(singleFeatureSample(featureDoc),annotation,rights);
  const output=await saveJson(out,[sample],options["--overwrite"]===true,[featurePath,annotationPath,rightsPath]);
  return{status:"DH51_COMPILED_SAMPLE_CREATED",output,sampleId:sample.sampleId,speakerId:sample.speakerId,
    sourceAudioSha256:sample.sourceAudioSha256,labelledFrames:sample.frames.length,
    unlabelledFrames:sample.provenance.unlabelledFrameCount,phoneInventory:sample.phoneInventory};
}
async function readCompiledSamples(paths){
  const samples=[];
  for(const file of paths){
    const parsed=await readJson(file),list=Array.isArray(parsed)?parsed:Array.isArray(parsed?.samples)?parsed.samples:parsed&&typeof parsed==="object"?[parsed]:null;
    assert(Array.isArray(list)&&list.length>0,"COMPILED_SAMPLE_FILE_INVALID: "+file);samples.push(...list);
  }
  const ids=new Set();for(const sample of samples){assert(typeof sample?.sampleId==="string"&&!ids.has(sample.sampleId),"COMPILED_SAMPLE_ID_DUPLICATE_OR_MISSING");ids.add(sample.sampleId)}
  return samples;
}
async function train(options){
  rejectUnknown(options,["--samples","--out","--split-seed","--min-duration-frames","--max-duration-frames","--variance-floor","--overwrite"]);
  assert(Array.isArray(options["--samples"]),"Required option missing: --samples");
  const out=required(options,"--out"),samples=await readCompiledSamples(options["--samples"]);
  const model=trainPhoneDurationModel(samples,{
    split:{seed:numeric(options,"--split-seed",5101)},
    minDurationFrames:numeric(options,"--min-duration-frames",1),
    maxDurationFrames:numeric(options,"--max-duration-frames",300),
    varianceFloor:numeric(options,"--variance-floor",0.05)
  });
  const checkpointSha256=createHash("sha256").update(JSON.stringify(model)).digest("hex");
  const checkpoint={...model,checkpointSha256,integrity:"SHA256_OF_JSON_PAYLOAD"};
  const output=await saveJson(out,checkpoint,options["--overwrite"]===true,options["--samples"]);
  return{status:"DH51_DURATION_MODEL_TRAINED",output,checkpointSha256,
    speakerCount:model.training.speakers.length,sampleCount:model.training.sampleIds.length,
    observedDurationRuns:model.training.observedRuns,statistics:model.statistics,
    speakerDisjoint:model.training.speakerDisjoint};
}
async function verify(options){
  rejectUnknown(options,["--model"]);
  const file=required(options,"--model"),checkpoint=await readJson(file);
  assert(checkpoint?.integrity==="SHA256_OF_JSON_PAYLOAD"&&SHA256.test(checkpoint.checkpointSha256||""),"DH89_CHECKPOINT_ENVELOPE_INVALID");
  const {checkpointSha256,integrity,...payload}=checkpoint;
  const actual=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  assert(actual===checkpointSha256,"DH89_CHECKPOINT_HASH_MISMATCH");
  assert(checkpoint.architecture==="AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1","DH51_DURATION_MODEL_REQUIRED");
  return{status:"DH51_DURATION_CHECKPOINT_VERIFIED",file:resolve(file),checkpointSha256,
    phoneCount:checkpoint.phoneInventory.length,observedDurationRuns:checkpoint.training.observedRuns};
}
async function main(){
  const{command,options}=parseArgs(process.argv.slice(2));
  if(!command||command==="help"||command==="--help"){process.stdout.write(USAGE);return}
  let result;if(command==="compile")result=await compile(options);else if(command==="train")result=await train(options);
  else if(command==="verify")result=await verify(options);else throw new Error("Unknown command: "+command+"\n"+USAGE);
  process.stdout.write(JSON.stringify(result,null,2)+"\n");
}
main().catch(error=>{process.stderr.write(JSON.stringify({error:error.message})+"\n");process.exitCode=1});
