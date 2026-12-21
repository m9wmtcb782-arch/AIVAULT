import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";

const root = process.cwd();
let server, origin;

function fixture() {
  const samples = [], pcmBySampleId = {}, sourceAudioBytesBySampleId = {};
  for (let speaker = 0; speaker < 3; speaker++) for (let take = 0; take < 2; take++) {
    const sampleId = `dh80-browser-${speaker}-${take}`;
    const bytes = Buffer.from([0x52,0x49,0x46,0x46,speaker,take,0x57,0x41,0x56]);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const pcm = new Float32Array(4000);
    for (let i=0;i<pcm.length;i++) pcm[i]=0.12*Math.sin(2*Math.PI*(190+speaker*17+take*9)*i/16000);
    samples.push({
      schemaVersion:"1.0.0", sampleId,
      audio:{sha256:hash,durationMs:250,sampleRateHz:16000,channels:1,container:"wav"},
      rights:{basis:"explicit_consent",evidenceRef:"fixture-rights-"+speaker,
        usageScope:"singing_model_training",consentConfirmed:true},
      recording:{language:"zh-TW",speakerId:"singer-"+speaker,mode:"singing",recordedOn:"2026-12-20"},
      transcript:{text:"測試"},
      annotation:{status:"approved",provenance:{annotatorId:"fixture-annotator",annotatedOn:"2026-12-20",
        reviewerId:"fixture-reviewer",reviewedOn:"2026-12-20"},
        units:[
          {startMs:0,endMs:100,text:"a",phone:"a",tone:1,confidence:1,kind:"phoneme"},
          {startMs:100,endMs:250,text:"b",phone:"b",tone:2,confidence:1,kind:"phoneme"}
        ]}
    });
    pcmBySampleId[sampleId]={pcm,sampleRate:16000,sourceAudioSha256:hash};
    sourceAudioBytesBySampleId[sampleId]=new Uint8Array(bytes);
  }
  return {manifest:{schemaVersion:"1.0.0",datasetId:"dh80-browser-worker-fixture",samples},
    pcmBySampleId,sourceAudioBytesBySampleId};
}

test.setTimeout(60000);
test.beforeAll(async()=>{
  server=createServer(async(req,res)=>{
    try{
      const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
      const relative=normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g,"");
      const path=join(root,relative||"index.html");
      const body=await readFile(path);
      const extension=extname(path);
      res.writeHead(200,{"content-type":extension===".mjs"?"text/javascript":extension===".html"?"text/html":"application/octet-stream","cache-control":"no-store"});
      res.end(body);
    }catch{res.writeHead(404);res.end("Not found");}
  });
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});

test("DH-80 module Worker runs CPU training and returns an integrity-checked checkpoint in Chromium",async({page})=>{
  await page.goto(origin+"/digital-human/native-phoneme/dh80-local-training-workbench.html");
  const data=fixture();
  const result=await page.evaluate(async({manifest,pcmEntries,byteEntries})=>{
    const pcmBySampleId={},sourceAudioBytesBySampleId={},transfer=[];
    for(const [id,entry] of Object.entries(pcmEntries)){
      const pcm=new Float32Array(entry.pcm);
      pcmBySampleId[id]={pcm,sampleRate:entry.sampleRate,sourceAudioSha256:entry.sourceAudioSha256};
      transfer.push(pcm.buffer);
    }
    for(const [id,bytes] of Object.entries(byteEntries)){
      const copy=new Uint8Array(bytes);
      sourceAudioBytesBySampleId[id]=copy; transfer.push(copy.buffer);
    }
    const worker=new Worker(new URL("./dh80-training-worker.mjs",location.href),{type:"module"});
    try{
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error("DH80_BROWSER_WORKER_TIMEOUT")),30000);
        worker.addEventListener("message",event=>{
          clearTimeout(timer);
          event.data?.ok?resolve(event.data.result):reject(new Error(event.data?.error?.message||"DH80_BROWSER_WORKER_FAILED"));
        },{once:true});
        worker.addEventListener("error",event=>{clearTimeout(timer);reject(new Error(event.message))},{once:true});
        worker.postMessage({requestId:"dh80-browser-smoke",payload:{
          manifest,pcmBySampleId,sourceAudioBytesBySampleId,
          trainingOptions:{epochs:1,hiddenSize:8,seed:23,readinessPolicy:{minSpeakersPerPartition:1,minSamplesPerSpeaker:1}}
        }},transfer);
      });
    }finally{worker.terminate();}
  },{
    manifest:data.manifest,
    pcmEntries:Object.fromEntries(Object.entries(data.pcmBySampleId).map(([id,x])=>[id,{pcm:Array.from(x.pcm),sampleRate:x.sampleRate,sourceAudioSha256:x.sourceAudioSha256}])),
    byteEntries:Object.fromEntries(Object.entries(data.sourceAudioBytesBySampleId).map(([id,x])=>[id,Array.from(x)]))
  });
  expect(result.status).toBe("EXPERIMENTAL_TRAINING_COMPLETED");
  expect(result.modelTraining).toBe(true);
  expect(result.sourceAudioVerification.verifiedSampleCount).toBe(6);
  expect(result.checkpoint).toBeTruthy();
  expect(result.pcmDecodeBindingIndependentlyVerified).toBe(false);
  expect(result.audioUploaded).toBe(false);
  expect(result.deployment).toBe(false);
});
