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
    asset:{version:"2.0",generator:"AIVAULT DH-81 browser fixture"},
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
      sourceType:"original_recording",evidenceRef:"dh81-test-rights-evidence",
      usageScope:"digital-human-viseme-calibration",rightsConfirmed:true,consentConfirmed:true
    },
    modelProvenance:{modelAccuracy:"NOT_VERIFIED",sampleRateCompatibility:"NOT_VERIFIED"},
    mapping:{
      mappingSetId:"dh81-synthetic-approved-map",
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
  const realBase=await readFile(join(root,"assets/dark-star/technical-dark-star-avatar.glb"));
  const realAssetSha=gitBlobSha1(realBase);
  if(realAssetSha.toLowerCase()!==modelFile.asset.gitBlobSha1.toLowerCase())
    throw new Error("Pinned Dark Star GLB Git Blob SHA-1 does not match DH-57 manifest");
  const realModelManifest=structuredClone(modelFile);
  const realAudio=wavFixture(),realAudioHash=sha256(realAudio);
  const realExport=exportDH73Dh69GlbAnimation({
    baseGlb:new Uint8Array(realBase),
    dh69Result:dh69Fixture(realAssetSha,realAudioHash),
    glbAssetGitBlobSha1:realAssetSha,
    modelManifest:realModelManifest
  });
  globalThis.__dh81Fixture={
    glb:Buffer.from(exported.glb),
    mismatchedGlb:Buffer.from(mismatched.glb),
    durationMismatchGlb:Buffer.from(durationMismatch.glb),
    realDarkStarGlb:Buffer.from(realExport.glb),
    realDarkStarAudio:realAudio,
    realDarkStarModelManifest:realModelManifest,
    audio,modelManifest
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
  server.listen(0,"127.0.0.1");await once(server,"listening");
  origin="http://127.0.0.1:"+server.address().port;
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});

test("DH-81 verifies DH-73 GLB provenance, DH-59 scene bindings and audio-clock morph playback",async({page})=>{
  const fixture=globalThis.__dh81Fixture,external=[];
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
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
  await expect(page.locator("#assetStatus")).toContainText("DH-57 model manifest");
  await page.locator("#glbFile").setInputFiles({
    name:"dh73-reviewed-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await expect(page.locator("#assetStatus")).toContainText("VALID");
  await expect(page.locator("#animationStatus")).toContainText("等待音訊檔案");
  await page.locator("#audioFile").setInputFiles({
    name:"dh81-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  await page.locator("#audio").evaluate(async audio=>{
    if(audio.readyState<1)await new Promise(resolve=>audio.addEventListener("loadedmetadata",resolve,{once:true}));
    await new Promise(resolve=>{
      audio.addEventListener("seeked",resolve,{once:true});
      audio.currentTime=0.5;
    });
  });
  await expect(page.locator("#weightsStatus")).toContainText("H_DDS_HighRes: h_expressions.AE_AA_h=0.500");
  await expect(page.locator("#weightsStatus")).toContainText("h_TeethDown: OutMiddle_tg_h=0.500");
  await expect(page.locator("#animationStatus")).toContainText("0.500 s");
  expect(external).toEqual([]);
});


test("DH-81 refuses to switch to a GLB bound to a different audio hash",async({page})=>{
  const fixture=globalThis.__dh81Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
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


test("DH-84 integrates playback profiler and exports a provenance-bound report",async({page})=>{
  const fixture=globalThis.__dh81Fixture,external=[];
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
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"dh73-reviewed-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"dh81-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  await page.locator("#startMeasurement").click();
  await expect(page.locator("#audio")).toHaveJSProperty("paused",false);
  await page.waitForTimeout(350);
  await page.locator("#pauseMeasurement").click();
  await expect(page.locator("#metricsStatus")).toContainText("樣本數：");
  await expect(page.locator("#exportMetrics")).toBeEnabled();
  const downloadPromise=page.waitForEvent("download");
  await page.locator("#exportMetrics").click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dh82-playback-profile-.*\.json$/);
  const report=JSON.parse(await readFile(await download.path(),"utf8"));
  expect(report.schema).toBe("aivault.dh82.playback-clock-profile.v1");
  expect(report.summary.sampleCount).toBeGreaterThanOrEqual(2);
  expect(report.sourceAudioSha256).toBe(sha256(fixture.audio));
  expect(report.exportedGlbSha256).toBe(sha256(fixture.glb));
  expect(report.uploaded).toBe(false);
  expect(report.persisted).toBe(false);
  expect(external).toEqual([]);
});


test("DH-85 syncs a local reference video and exports frame-comparison evidence",async({page})=>{
  const fixture=globalThis.__dh81Fixture,external=[];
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
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"dh73-reviewed-animation.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"dh85-source.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");

  const videoFixture=await page.evaluate(async()=>{
    if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)
      throw new Error("MediaRecorder/canvas captureStream unavailable in this browser");
    const canvas=document.createElement("canvas");canvas.width=320;canvas.height=180;
    const context=canvas.getContext("2d"),stream=canvas.captureStream(30);
    const mimeType=MediaRecorder.isTypeSupported("video/webm;codecs=vp8")?"video/webm;codecs=vp8":"video/webm";
    const recorder=new MediaRecorder(stream,{mimeType}),chunks=[];
    recorder.addEventListener("dataavailable",event=>{if(event.data.size)chunks.push(event.data);});
    const stopped=new Promise(resolve=>recorder.addEventListener("stop",resolve,{once:true}));
    recorder.start();
    const start=performance.now();
    await new Promise(resolve=>{
      const draw=now=>{
        const x=Math.round(((now-start)%900)/900*250);
        context.fillStyle="#f0f3f8";context.fillRect(0,0,320,180);
        context.fillStyle="#2456a6";context.fillRect(x,55,70,70);
        if(now-start<1200)requestAnimationFrame(draw);else resolve();
      };
      requestAnimationFrame(draw);
    });
    recorder.stop();await stopped;stream.getTracks().forEach(track=>track.stop());
    const blob=new Blob(chunks,{type:recorder.mimeType});
    return {bytes:Array.from(new Uint8Array(await blob.arrayBuffer())),type:blob.type};
  });
  const videoBytes=Buffer.from(videoFixture.bytes);
  await page.locator("#referenceVideoFile").setInputFiles({
    name:"dh85-reference.webm",mimeType:"video/webm",buffer:videoBytes
  });
  await expect(page.locator("#videoStatus")).toContainText("參考影片 SHA-256");
  await expect(page.locator("#captureReferenceFrame")).toBeEnabled();
  await page.locator("#startMeasurement").click();
  await expect(page.locator("#referenceVideo")).toHaveJSProperty("paused",false);
  await page.waitForTimeout(250);
  await page.locator("#pauseMeasurement").click();
  await page.locator("#captureReferenceFrame").click();
  await expect(page.locator("#videoStatus")).toContainText("已記錄影格：1/24");
  await expect(page.locator("#exportComparison")).toBeEnabled();
  const downloadPromise=page.waitForEvent("download");
  await page.locator("#exportComparison").click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dh85-local-av-comparison-.*\.json$/);
  const report=JSON.parse(await readFile(await download.path(),"utf8"));
  expect(report.schema).toBe("aivault.dh85.local-av-animation-comparison.v1");
  expect(report.sourceAudioSha256).toBe(sha256(fixture.audio));
  expect(report.exportedGlbSha256).toBe(sha256(fixture.glb));
  expect(report.referenceVideoSha256).toBe(sha256(videoBytes));
  expect(report.capturedReferenceFramesMs).toHaveLength(1);
  expect(report.uploaded).toBe(false);
  expect(report.persisted).toBe(false);
  expect(external).toEqual([]);
});


// Long-session regression is kept on the existing DH-81/DH-82 playback path,
// rather than maintaining a second audio-clock playback page.
test("DH-81 maintains audio-clock synchronization through a 30-second looping session",async({page})=>{
  const fixture=globalThis.__dh81Fixture,external=[];
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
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
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"dh81-long-session.glb",mimeType:"model/gltf-binary",buffer:fixture.glb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await page.locator("#audioFile").setInputFiles({
    name:"dh81-long-session.wav",mimeType:"audio/wav",buffer:fixture.audio
  });
  await expect(page.locator("#assetStatus")).toContainText("MATCH");
  await page.locator("#maxClockDrift").fill("50");
  await page.locator("#maxFrameInterval").fill("1000");
  await page.locator("#audio").evaluate(audio=>{audio.loop=true;});
  await page.locator("#startMeasurement").click();
  await expect(page.locator("#audio")).toHaveJSProperty("paused",false);
  await page.waitForTimeout(30_000);
  await page.locator("#pauseMeasurement").click();
  await expect(page.locator("#exportMetrics")).toBeEnabled();
  const downloadPromise=page.waitForEvent("download");
  await page.locator("#exportMetrics").click();
  const download=await downloadPromise;
  const report=JSON.parse(await readFile(await download.path(),"utf8"));
  expect(report.schema).toBe("aivault.dh82.playback-clock-profile.v1");
  expect(report.summary.durationWallMs).toBeGreaterThanOrEqual(29_000);
  expect(report.summary.totalSamples).toBeGreaterThan(500);
  expect(report.summary.clockDriftMaxAbsMs).toBeLessThanOrEqual(50);
  expect(report.summary.discontinuityCount).toBeGreaterThanOrEqual(1);
  expect(report.sourceAudioSha256).toBe(sha256(fixture.audio));
  expect(report.exportedGlbSha256).toBe(sha256(fixture.glb));
  expect(report.uploaded).toBe(false);
  expect(report.persisted).toBe(false);
  expect(external).toEqual([]);
});


test("DH-81 rejects matching-hash audio whose decoded duration differs from the reviewed timeline",async({page})=>{
  const fixture=globalThis.__dh81Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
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


test("DH-81 freezes and resumes the facial timeline with audio pause and resume",async({page})=>{
  const fixture=globalThis.__dh81Fixture;
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.modelManifest)
  }));
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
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
  expect(Number.isFinite(pausedTime)).toBe(true);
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


test("DH-81 exports a test-only timeline into the pinned real Dark Star GLB and plays its morph targets",async({page})=>{
  test.setTimeout(120_000);
  const fixture=globalThis.__dh81Fixture,external=[];
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**",async route=>{
    const url=new URL(route.request().url()),marker="/npm/three@0.180.0/";
    const relative=url.pathname.split(marker)[1];
    const path=join(root,"node_modules/three",relative);
    await route.fulfill({status:200,contentType:"text/javascript",body:await readFile(path)});
  });
  await page.route("**/dh57-dark-star-model-manifest.json",route=>route.fulfill({
    status:200,contentType:"application/json",body:JSON.stringify(fixture.realDarkStarModelManifest)
  }));
  page.on("request",request=>{
    if(!request.url().startsWith(origin)&&!request.url().startsWith("https://cdn.jsdelivr.net/npm/three@0.180.0/")&&
      !request.url().startsWith("blob:"))external.push(request.url());
  });
  await page.goto(origin+"/digital-human/native-phoneme/dh81-glb-animation-playback.html");
  await page.locator("#glbFile").setInputFiles({
    name:"pinned-dark-star-reviewed-test-timeline.glb",mimeType:"model/gltf-binary",buffer:fixture.realDarkStarGlb
  });
  await expect(page.locator("#assetStatus")).toContainText("DH-59 runtime scene");
  await expect(page.locator("#assetStatus")).toContainText("VALID");
  await page.locator("#audioFile").setInputFiles({
    name:"pinned-dark-star-test-source.wav",mimeType:"audio/wav",buffer:fixture.realDarkStarAudio
  });
  await expect(page.locator("#assetStatus")).toContainText("音訊長度：1000 ms · MATCH");
  await page.locator("#audio").evaluate(async audio=>{
    if(audio.readyState<1)await new Promise(resolve=>audio.addEventListener("loadedmetadata",resolve,{once:true}));
    await new Promise(resolve=>{
      audio.addEventListener("seeked",resolve,{once:true});
      audio.currentTime=0.5;
    });
  });
  await expect(page.locator("#animationStatus")).toContainText("0.500 s");
  await expect(page.locator("#weightsStatus")).toContainText("0.500");
  expect(external).toEqual([]);
});
