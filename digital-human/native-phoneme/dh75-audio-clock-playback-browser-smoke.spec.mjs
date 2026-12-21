import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { exportDH73Dh69GlbAnimation } from "./dh73-dh69-glb-animation-export.mjs";

const root=process.cwd();
let server,origin,modelManifest,bindingManifest;
const modelFile=await readFile(join(root,"digital-human/native-phoneme/dh57-dark-star-model-manifest.json"),"utf8").then(JSON.parse);
const bindingFile=await readFile(join(root,"digital-human/native-phoneme/dh57-dark-star-channel-bindings.json"),"utf8").then(JSON.parse);

function gitBlobSha1(bytes){
  return createHash("sha1").update(Buffer.from("blob "+bytes.length+"\0")).update(bytes).digest("hex");
}
function sha256(bytes){return createHash("sha256").update(bytes).digest("hex");}
function makeBaseGlb(manifest){
  const binaryParts=[],bufferViews=[],accessors=[],meshes=[],nodes=[];
  let byteOffset=0;
  const appendVec3=(values)=>{
    const raw=Buffer.alloc(36);
    for(let i=0;i<9;i++)raw.writeFloatLE(values[i]??0,i*4);
    const bufferView=bufferViews.length;
    bufferViews.push({buffer:0,byteOffset,byteLength:36});
    accessors.push({bufferView,byteOffset:0,componentType:5126,count:3,type:"VEC3"});
    binaryParts.push(raw);byteOffset+=raw.length;
    return accessors.length-1;
  };
  for(let meshIndex=0;meshIndex<manifest.nodes.length;meshIndex++){
    const spec=manifest.nodes[meshIndex];
    const basePosition=appendVec3([0,0,0,1,0,0,0,1,0]);
    const targets=spec.morphTargets.map((target,index)=>({POSITION:appendVec3([
      index===0?0.03:0,0,0, index===0?0:0.03,0,0, 0,index===0?0.03:0,0
    ])}));
    meshes.push({
      name:spec.meshName,
      extras:{targetNames:spec.morphTargets.map(target=>target.name)},
      primitives:[{attributes:{POSITION:basePosition},targets}]
    });
    nodes.push({name:spec.nodeId,mesh:meshIndex});
  }
  const bin=Buffer.concat(binaryParts);
  const doc={
    asset:{version:"2.0",generator:"AIVAULT DH-75 browser fixture"},
    scene:0,scenes:[{nodes:nodes.map((_,i)=>i)}],nodes,meshes,
    buffers:[{byteLength:bin.length}],bufferViews,accessors
  };
  const encoded=Buffer.from(JSON.stringify(doc)),jsonLength=(encoded.length+3)&~3,binLength=(bin.length+3)&~3;
  const out=Buffer.alloc(12+8+jsonLength+8+binLength);
  out.writeUInt32LE(0x46546c67,0);out.writeUInt32LE(2,4);out.writeUInt32LE(out.length,8);
  out.writeUInt32LE(jsonLength,12);out.writeUInt32LE(0x4e4f534a,16);
  out.fill(0x20,20,20+jsonLength);encoded.copy(out,20);
  const binHeader=20+jsonLength;out.writeUInt32LE(binLength,binHeader);out.writeUInt32LE(0x004e4942,binHeader+4);
  bin.copy(out,binHeader+8);
  return out;
}
function wavFixture(){
  const sampleRate=16_000,frames=sampleRate,bytes=Buffer.alloc(44+frames*2);
  bytes.write("RIFF",0);bytes.writeUInt32LE(36+frames*2,4);bytes.write("WAVE",8);
  bytes.write("fmt ",12);bytes.writeUInt32LE(16,16);bytes.writeUInt16LE(1,20);bytes.writeUInt16LE(1,22);
  bytes.writeUInt32LE(sampleRate,24);bytes.writeUInt32LE(sampleRate*2,28);bytes.writeUInt16LE(2,32);
  bytes.writeUInt16LE(16,34);bytes.write("data",36);bytes.writeUInt32LE(frames*2,40);
  for(let i=0;i<frames;i++)bytes.writeInt16LE(Math.round(0.12*Math.sin(2*Math.PI*220*i/sampleRate)*32767),44+i*2);
  return bytes;
}
function dh69Fixture(assetSha,audioHash,durationMs=1000){
  const nodes=modelManifest.nodes.map(spec=>({
    nodeId:spec.nodeId,
    weights:spec.morphTargets.map((_,index)=>index===0?0:0)
  }));
  const frames=[0,durationMs/2,durationMs].map((timeMs,i)=>({
    frameIndex:i,timeMs,
    nodes:nodes.map(node=>({
      nodeId:node.nodeId,
      weights:node.weights.map((_,index)=>index===0?i/2:0)
    }))
  }));
  return {
    schema:"aivault.dh69.reviewed-viseme-morph-timeline.v1",
    status:"READY_FOR_DH59_SCENE_ADAPTER",
    morphTimelineReady:true,readyForDH59:true,playbackReady:false,
    uploaded:false,persisted:false,alignmentStatus:"human_reviewed_complete",
    sourceAudioSha256:audioHash,durationMs,
    rightsEvidence:{
      sourceType:"original_recording",evidenceRef:"dh75-test-rights-evidence",
      usageScope:"digital-human-viseme-calibration",rightsConfirmed:true,consentConfirmed:true
    },
    modelProvenance:{modelAccuracy:"NOT_VERIFIED",sampleRateCompatibility:"NOT_VERIFIED"},
    mapping:{
      mappingSetId:"dh75-synthetic-approved-map",
      mappingStatus:"APPROVED_ENTRIES_ONLY",
      approvedCount:1,candidateCount:0,emittedPhoneCount:1,
      assetGitBlobSha1:assetSha
    },
    phoneVisemeTimeline:{summary:{resolvedPhones:1,mappedVisemes:1}},
    faceControlTimeline:{summary:{unmappedFrames:0}},
    morphTimeline:{
      schemaVersion:"1.0.0",method:"DH57_CALLER_VERIFIED_GLTF_MORPH_BINDINGS",
      rendererApplied:false,glbParsed:false,
      sourceAudioSha256:audioHash,durationMs,frameRate:30,frameCount:3,
      bindings:bindingManifest.bindings,frames
    },
    unmappedPhones:[],blockedReasons:[],
    summary:{
      reviewedPhoneCount:1,mappedPhones:1,unmappedPhones:0,
      mappedFrames:3,unmappedFrames:0,allFramesMapped:true,
      morphFrameCount:3,morphBindingCount:bindingManifest.bindings.length,
      nodeCount:modelManifest.nodes.length,pitchOverlayProvided:false,
      partialTimeline:false,morphTimelineReady:true
    },
    modelAccuracy:"NOT_VERIFIED",sampleRateCompatibility:"NOT_VERIFIED"
  };
}

test.setTimeout(60000);
test.beforeAll(async()=>{
  const base=makeBaseGlb(modelFile);
  const assetSha=gitBlobSha1(base);
  modelManifest=structuredClone(modelFile);
  modelManifest.asset.gitBlobSha1=assetSha;
  bindingManifest=bindingFile;
  const audio=wavFixture(),audioHash=sha256(audio);
  const mismatchedAudio=Buffer.from(audio);mismatchedAudio[44]^=1;
  const exported=exportDH73Dh69GlbAnimation({
    baseGlb:new Uint8Array(base),
    dh69Result:dh69Fixture(assetSha,audioHash),
    glbAssetGitBlobSha1:assetSha,
    modelManifest
  });
  const mismatchedAudioHash="e".repeat(64);
  const mismatched=exportDH73Dh69GlbAnimation({
    baseGlb:new Uint8Array(base),
    dh69Result:dh69Fixture(assetSha,mismatchedAudioHash),
    glbAssetGitBlobSha1:assetSha,
    modelManifest
  });
  const durationMismatch=exportDH73Dh69GlbAnimation({
    baseGlb:new Uint8Array(base),
    dh69Result:dh69Fixture(assetSha,audioHash,1200),
    glbAssetGitBlobSha1:assetSha,
    modelManifest
  });
  globalThis.__dh75Fixture={
    glb:Buffer.from(exported.glb),
    mismatchedGlb:Buffer.from(mismatched.glb),
    durationMismatchGlb:Buffer.from(durationMismatch.glb),
    audio,mismatchedAudio,modelManifest
  };
  server=createServer(async(req,res)=>{
    try{
      const pathname=decodeURIComponent(new URL(req.url,"http://localhost").pathname);
      const relative=normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g,"");
      const path=join(root,relative||"index.html");
      const body=await readFile(path),ext=extname(path);
      const type=ext===".html"?"text/html":ext===".mjs"?"text/javascript":ext===".json"?"application/json":"application/octet-stream";
      res.writeHead(200,{"content-type":type,"cache-control":"no-store"});res.end(body);
    }catch{res.writeHead(404);res.end("Not found");}
  });
  server.listen(0,"127.0.0.1");await once(server,"listening");  origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});

test("DH-75 verifies DH-73 GLB provenance, DH-59 scene bindings and audio-clock morph playback",async({page})=>{
  const fixture=globalThis.__dh75Fixture,external=[];
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url());
    const marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  page.on("request",request=>{
    if(!request.url().startsWith(origin)&&!request.url().startsWith("https://cdn.jsdelivr.net/npm/three@0.180.0/")&&
      !request.url().startsWith("blob:"))external.push(request.url());
  });
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await expect(page.locator("#assetStatus")).toContainText("DH-57 model manifest");
  await page.locator("#glbFile").setInputFiles({
    name:"dh73-reviewed-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await expect(page.locator("#assetStatus")).toContainText("VALID");
  await expect(page.locator("#animationStatus")).toContainText("等待音訊檔案");
  await page.locator("#audioFile").setInputFiles({
    name:"dh75-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  await page.locator("#audio").evaluate(async audio=>{
    if(audio.readyState<1)await new Promise(resolve=>audio.addEventListener("loadedmetadata",resolve,{once:true}));
    await new Promise(resolve=>{
      audio.addEventListener("seeked",resolve,{once:true});
      audio.currentTime=0.5;
    });
  });
  await expect(page.locator("#weightsStatus")).toContainText("0.500");
  await expect(page.locator("#animationStatus")).toContainText("0.500 s");
  expect(external).toEqual([]);
});


test("DH-75 refuses to switch to a GLB bound to a different audio hash",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"matching-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"matching-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  await page.locator("#glbFile").setInputFiles({
    name:"different-audio-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.mismatchedGlb
  });
  await expect(page.locator("#assetStatus")).toContainText("sourceAudioSha256 不相符");
  await expect(page.locator("#assetStatus")).toHaveClass(/bad/);
});


test("DH-75 clears the previously loaded audio when a replacement audio hash mismatches",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"matching-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"matching-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  const before=await page.locator("#audio").evaluate(audio=>audio.currentSrc);
  expect(before).toContain("blob:");
  await page.locator("#audioFile").setInputFiles({
    name:"wrong-source.wav",mimeType:"audio/wav",buffer:fixture.mismatchedAudio
  });
  await expect(page.locator("#assetStatus")).toContainText("sourceAudioSha256 不相符");
  const cleared=await page.locator("#audio").evaluate(audio=>({
    paused:audio.paused,
    sourceAttribute:audio.getAttribute("src"),
    readyState:audio.readyState
  }));
  expect(cleared.paused).toBe(true);
  expect(cleared.sourceAttribute).toBe(null);
  expect(cleared.readyState).toBe(0);
  await expect(page.locator("#animationStatus")).toContainText("音訊已清除");
});


test("DH-76 rejects matching-hash audio whose decoded duration differs from the reviewed timeline",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"duration-mismatch.glb",mimeType:"model/gltf-binary",buffer:fixture.durationMismatchGlb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"one-second-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("音訊長度 1000 ms 與 DH-73 durationMs 1200 ms 不相符");
  await expect(page.locator("#assetStatus")).toHaveClass(/bad/);
  const cleared=await page.locator("#audio").evaluate(audio=>({
    paused:audio.paused,sourceAttribute:audio.getAttribute("src"),readyState:audio.readyState
  }));
  expect(cleared.paused).toBe(true);
  expect(cleared.sourceAttribute).toBe(null);
  expect(cleared.readyState).toBe(0);
});
test("DH-77 advances the facial morph timeline during actual audio playback",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"playback-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"playback-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  const playback=await page.locator("#audio").evaluate(async audio=>{
    audio.muted=true;
    audio.playbackRate=1;
    await audio.play();
    const start=audio.currentTime;
    await new Promise((resolve,reject)=>{
      const deadline=performance.now()+1500;
      const poll=()=>{
        if(audio.currentTime>=start+0.25){resolve();return;}
        if(audio.paused){reject(new Error("audio playback stopped before clock advanced"));return;}
        if(performance.now()>deadline){reject(new Error("audio playback clock did not advance"));return;}
        requestAnimationFrame(poll);
      };
      poll();
    });
    const result={start,currentTime:audio.currentTime,paused:audio.paused};
    audio.pause();
    return result;
  });
  expect(playback.paused).toBe(false);
  expect(playback.currentTime-playback.start).toBeGreaterThanOrEqual(0.25);
  await expect(page.locator("#animationStatus")).toContainText("動畫時間");
  const statusText=await page.locator("#animationStatus").textContent();
  const times=[...statusText.matchAll(/(?:音訊時間|動畫時間) ([0-9.]+) s/g)].map(match=>Number(match[1]));
  expect(times).toHaveLength(2);
  expect(Math.abs(times[0]-times[1])).toBeLessThanOrEqual(0.05);
  const weightText=await page.locator("#weightsStatus").textContent();
  const firstWeight=Number(weightText.match(/=([0-9.]+)/)?.[1]);
  expect(firstWeight).toBeGreaterThan(0.15);
  expect(firstWeight).toBeLessThan(0.85);
});

test("DH-78 freezes and resumes the facial timeline with audio pause and resume",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const assetPath=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(assetPath)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"pause-resume-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"pause-resume-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  const first=await page.locator("#audio").evaluate(async audio=>{
    audio.muted=true;
    await audio.play();
    const start=audio.currentTime;
    await new Promise((resolve,reject)=>{
      const deadline=performance.now()+1200;
      const poll=()=>{
        if(audio.currentTime>=start+0.2){resolve();return;}
        if(audio.paused||performance.now()>deadline){reject(new Error("audio did not reach pause checkpoint"));return;}
        requestAnimationFrame(poll);
      };poll();
    });
    audio.pause();
    return audio.currentTime;
  });
  const pausedStatus=await page.locator("#animationStatus").textContent();
  const pausedTime=Number(pausedStatus.match(/動畫時間 ([0-9.]+) s/)?.[1]);
  expect(Math.abs(pausedTime-first)).toBeLessThanOrEqual(0.03);
  await page.waitForTimeout(180);
  const frozenStatus=await page.locator("#animationStatus").textContent();
  const frozenTime=Number(frozenStatus.match(/動畫時間 ([0-9.]+) s/)?.[1]);
  expect(Math.abs(frozenTime-pausedTime)).toBeLessThanOrEqual(0.001);
  const resumed=await page.locator("#audio").evaluate(async audio=>{
    const start=audio.currentTime;
    await audio.play();
    await new Promise((resolve,reject)=>{
      const deadline=performance.now()+1000;
      const poll=()=>{
        if(audio.currentTime>=start+0.1){resolve();return;}
        if(audio.paused||performance.now()>deadline){reject(new Error("audio did not resume clock"));return;}
        requestAnimationFrame(poll);
      };poll();
    });
    audio.pause();
    return audio.currentTime;
  });
  const resumedStatus=await page.locator("#animationStatus").textContent();
  const resumedTime=Number(resumedStatus.match(/動畫時間 ([0-9.]+) s/)?.[1]);
  expect(resumed-first).toBeGreaterThanOrEqual(0.1);
  expect(Math.abs(resumedTime-resumed)).toBeLessThanOrEqual(0.03);
});

test("DH-79 keeps the facial timeline aligned during a 30-second looping playback session",async({page})=>{
  const fixture=globalThis.__dh75Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const assetPath=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(assetPath)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh75-audio-clock-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"extended-session-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"extended-session-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  const result=await page.locator("#audio").evaluate(async audio=>{
    audio.muted=true;
    audio.loop=true;
    audio.playbackRate=1;
    await audio.play();
    const started=performance.now();
    let samples=0,maxDriftSeconds=0;
    await new Promise((resolve,reject)=>{
      const sample=()=>{
        if(audio.paused){reject(new Error("audio unexpectedly paused during extended playback"));return;}
        const status=document.querySelector("#animationStatus")?.textContent??"";
        const values=[...status.matchAll(/(?:音訊時間|動畫時間) ([0-9.]+) s/g)].map(match=>Number(match[1]));
        if(values.length===2){
          maxDriftSeconds=Math.max(maxDriftSeconds,Math.abs(values[0]-values[1]));
          samples++;
        }
        if(performance.now()-started>=30_000){resolve();return;}
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    audio.pause();
    return {elapsedMs:performance.now()-started,samples,maxDriftSeconds,paused:audio.paused};
  });
  expect(result.paused).toBe(true);
  expect(result.elapsedMs).toBeGreaterThanOrEqual(30_000);
  expect(result.samples).toBeGreaterThan(500);
  expect(result.maxDriftSeconds).toBeLessThanOrEqual(0.05);
});
