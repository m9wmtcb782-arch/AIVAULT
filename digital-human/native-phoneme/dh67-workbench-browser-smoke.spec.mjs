import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { webcrypto } from "node:crypto";
import { DH46_MODEL_SCHEMA } from "./dh46-bidirectional-gru-runtime.mjs";
import { DH47_TRAINING_SCHEMA } from "./dh47-cpu-gru-trainer.mjs";
import { exportDH48Checkpoint } from "./dh48-checkpoint-integrity.mjs";

const root = process.cwd();
let server, origin, checkpoint, wav;
test.setTimeout(60000);

function modelFixture() {
  const inputSize=46, hiddenSize=2;
  const direction=()=>({
    inputKernel:new Array(hiddenSize*3*inputSize).fill(0),
    recurrentKernel:new Array(hiddenSize*3*hiddenSize).fill(0),
    inputBias:new Array(hiddenSize*3).fill(0),
    recurrentBias:new Array(hiddenSize*3).fill(0)
  });
  return {
    schema:DH46_MODEL_SCHEMA,version:"dh67-browser-fixture",inputSize,hiddenSize,
    labels:[JSON.stringify(["a",1]),JSON.stringify(["i",2])],
    normalization:{mean:new Array(inputSize).fill(0),scale:new Array(inputSize).fill(1)},
    forward:direction(),backward:direction(),
    outputKernel:new Array(2*hiddenSize*2).fill(0),outputBias:[1,0],
    weightsSource:"AIVAULT_DH47_CPU_TRAINER",trainedWeightsVerified:false,
    training:{
      schema:DH47_TRAINING_SCHEMA,
      trainingStatus:"TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW",
      weightsPersisted:false,
      speakerIds:{train:["fixture-train"],validation:["fixture-validation"],test:["fixture-test"]},
      sourceSampleIds:["fixture-sample"],
      sourceAudioSha256:["a".repeat(64)]
    }
  };
}
function wavFixture() {
  const sampleRate=16000,frames=sampleRate*2;
  const bytes=Buffer.alloc(44+frames*2);
  bytes.write("RIFF",0);bytes.writeUInt32LE(36+frames*2,4);
  bytes.write("WAVE",8);bytes.write("fmt ",12);bytes.writeUInt32LE(16,16);
  bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(sampleRate,24);bytes.writeUInt32LE(sampleRate*2,28);
  bytes.writeUInt16LE(2,32);bytes.writeUInt16LE(16,34);
  bytes.write("data",36);bytes.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++){
    const value=.25*Math.sin(2*Math.PI*220*i/sampleRate);
    bytes.writeInt16LE(Math.round(value*32767),44+i*2);
  }
  return bytes;
}

test.beforeAll(async()=>{
  checkpoint=(await exportDH48Checkpoint(modelFixture(),{cryptoProvider:webcrypto})).checkpoint;
  wav=wavFixture();
  server=createServer(async(req,res)=>{
    try{
      const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
      const relative=normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g,"");
      const path=join(root,relative||"index.html");
      const body=await readFile(path);
      const ext=extname(path);
      const type=ext===".html"?"text/html":ext===".mjs"?"text/javascript":ext===".json"?"application/json":"application/octet-stream";
      res.writeHead(200,{"content-type":type,"cache-control":"no-store"});res.end(body);
    }catch{res.writeHead(404);res.end("Not found");}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});

test("imports a verified DH-48 checkpoint and runs local DH-67 inference with rights gate",async({page})=>{
  const external=[];
  page.on("request",request=>{if(!request.url().startsWith(origin))external.push(request.url());});
  await page.goto(origin+"/digital-human/native-phoneme/dh67-long-audio-workbench.html");
  await page.locator("#modelFile").setInputFiles({
    name:"fixture-dh48.json",mimeType:"application/json",buffer:Buffer.from(checkpoint)
  });
  await expect(page.locator("#modelStatus")).toContainText("檢查點完整性通過");
  await page.locator("#audioFile").setInputFiles({
    name:"fixture.wav",mimeType:"audio/wav",buffer:wav
  });
  await page.locator("#evidenceRef").fill("synthetic-browser-test-fixture");
  await page.locator("#rightsConfirmed").check();
  await page.locator("#consentConfirmed").check();
  await expect(page.locator("#runButton")).toBeEnabled();
  await page.locator("#runButton").click();
  await expect(page.locator("#resultStatus")).toContainText("CANDIDATE_ONLY",{timeout:20000});
  await expect(page.locator("#candidateRows tr").first()).toBeVisible();
  await expect(page.locator("#report")).toContainText("NOT_VERIFIED");
  await expect(page.locator("#downloadButton")).toBeEnabled();
  expect(external).toEqual([]);
});
