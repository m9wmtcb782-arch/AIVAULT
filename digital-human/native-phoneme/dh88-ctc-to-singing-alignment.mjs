#!/usr/bin/env node
/**
 * DH-88: offline adapter from DH-87 CTC posterior export to DH-63 alignment.
 * Requires a separately trained DH-51 phone-duration model.
 */
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { alignSingingPhonemes } from "./dh63-singing-forced-aligner.mjs";

const USAGE=`DH-88 CTC-to-singing-alignment CLI (Node.js 22+)

Align:
  node dh88-ctc-to-singing-alignment.mjs align \
    --posterior ctc-posterior.json --duration-model dh51-duration-model.json \
    --out alignment-candidate.json
    [--min-duration-frames 1] [--max-duration-frames 120]
    [--duration-weight 1] [--overwrite]

The posterior file must use DH87_CTC_POSTERIOR_FRAMES_V1. The duration model must use
AIVAULT_DH51_LOGNORMAL_PHONE_DURATION_V1 and exactly match the phone inventory order.
`;
function assert(ok,message){if(!ok)throw new Error(message)}
function parseArgs(argv){
  const command=argv[0],options={};
  for(let i=1;i<argv.length;i++){
    const key=argv[i];
    assert(key.startsWith("--"),"Unexpected argument: "+key);
    assert(!Object.hasOwn(options,key),"Duplicate option: "+key);
    if(key==="--overwrite"){options[key]=true;continue}
    const value=argv[++i];
    assert(value&&!value.startsWith("--"),"Missing value for "+key);
    options[key]=value;
  }
  return{command,options};
}
function rejectUnknown(options,allowed){for(const key of Object.keys(options))assert(allowed.includes(key),"Unsupported option: "+key)}
function required(options,key){assert(typeof options[key]==="string"&&options[key].trim(),"Required option missing: "+key);return options[key]}
function numeric(options,key,fallback){if(options[key]===undefined)return fallback;const value=Number(options[key]);assert(Number.isFinite(value),"Invalid numeric option: "+key);return value}
async function readJson(file){
  try{return JSON.parse(await readFile(file,"utf8"))}
  catch(error){throw new Error("Cannot parse "+file+": "+error.message)}
}
async function saveJson(file,value,overwrite,inputs){
  const output=resolve(file);
  assert(!inputs.map(item=>resolve(item)).includes(output),"Output path must not overwrite an input file");
  try{await writeFile(output,JSON.stringify(value,null,2)+"\n",{encoding:"utf8",flag:overwrite?"w":"wx"})}
  catch(error){if(error.code==="EEXIST")throw new Error("Output already exists; use --overwrite only if replacement is intended");throw error}
  return output;
}
async function align(options){
  rejectUnknown(options,["--posterior","--duration-model","--out","--min-duration-frames","--max-duration-frames","--duration-weight","--overwrite"]);
  const posteriorPath=required(options,"--posterior");
  const durationPath=required(options,"--duration-model");
  const outputPath=required(options,"--out");
  const posterior=await readJson(posteriorPath),durationModel=await readJson(durationPath);
  assert(posterior?.schema==="DH87_CTC_POSTERIOR_FRAMES_V1","DH87_POSTERIOR_SCHEMA_REQUIRED");
  assert(Array.isArray(posterior.phoneInventory)&&Array.isArray(posterior.targetPhones)&&
    Array.isArray(posterior.phonePosteriorFrames),"DH87_POSTERIOR_FIELDS_INVALID");
  assert(Number.isFinite(posterior.frameHopSeconds)&&posterior.frameHopSeconds>0,"DH87_FRAME_HOP_INVALID");
  const result=alignSingingPhonemes({
    phonemes:posterior.targetPhones.map(symbol=>({symbol})),
    frameProbabilities:posterior.phonePosteriorFrames,
    phoneInventory:posterior.phoneInventory,
    durationModel,
    hopMs:posterior.frameHopSeconds*1000,
    sourceAudioSha256:posterior.sourceAudioSha256,
    minDurationFrames:numeric(options,"--min-duration-frames",1),
    maxDurationFrames:numeric(options,"--max-duration-frames",120),
    durationWeight:numeric(options,"--duration-weight",1)
  });
  const segmentOffsetMs=(posterior.segmentStartSeconds??0)*1000;
  const document={
    ...result,
    phonemes:result.phonemes.map(span=>({
      ...span,
      sourceStartMs:segmentOffsetMs+span.startMs,
      sourceEndMs:segmentOffsetMs+span.endMs
    })),
    sampleId:posterior.sampleId,
    speakerId:posterior.speakerId,
    segmentStartSeconds:posterior.segmentStartSeconds??0,
    candidateOnly:true,
    humanReviewRequired:true
  };
  const output=await saveJson(outputPath,document,options["--overwrite"]===true,[posteriorPath,durationPath]);
  return{
    status:"ALIGNMENT_CANDIDATE_CREATED",output,
    sampleId:document.sampleId,sourceAudioSha256:document.sourceAudioSha256,
    phonemeCount:document.summary.phonemeCount,frameCount:document.summary.frameCount,
    durationMs:document.summary.durationMs,alignmentStatus:document.alignmentStatus,
    warnings:document.warnings,humanReviewRequired:true
  };
}
async function main(){
  const{command,options}=parseArgs(process.argv.slice(2));
  if(!command||command==="help"||command==="--help"){process.stdout.write(USAGE);return}
  assert(command==="align","Unknown command: "+command+"\n"+USAGE);
  const result=await align(options);
  process.stdout.write(JSON.stringify(result,null,2)+"\n");
}
main().catch(error=>{process.stderr.write(JSON.stringify({error:error.message})+"\n");process.exitCode=1});
