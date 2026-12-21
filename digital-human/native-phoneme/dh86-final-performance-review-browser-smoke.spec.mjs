import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";

const root=process.cwd();
let server,origin;
const AUDIO="a".repeat(64),GLB="b".repeat(64),VIDEO="c".repeat(64),MODEL="d".repeat(40);
function sha256(bytes){return createHash("sha256").update(bytes).digest("hex");}
function report(extra={}){
  return {
    schema:"aivault.dh85.local-av-animation-comparison.v1",
    sourceAudioSha256:AUDIO,exportedGlbSha256:GLB,modelSourceGitBlobSha1:MODEL,
    referenceVideoSha256:VIDEO,audioDurationMs:60_000,referenceVideoDurationMs:60_000,
    videoOffsetMs:0,syncToleranceMs:80,lastMeasuredVideoDriftMs:12,
    capturedReferenceFramesMs:[0,30_000,59_000],
    playbackClockSummary:{
      sampleCount:120,status:"WITHIN_CONFIGURED_THRESHOLDS",
      clockDriftP95AbsMs:4,frameIntervalP95Ms:17,estimatedDroppedFrames:0
    },
    uploaded:false,persisted:false,
    ...extra
  };
}
async function openWorkbench(page,fixture){
  await page.goto(origin+"/digital-human/native-phoneme/dh86-final-performance-review-workbench.html");
  await page.locator("#comparisonFile").setInputFiles({
    name:"dh85-comparison.json",mimeType:"application/json",buffer:fixture
  });
  await expect(page.locator("#reportStatus")).toContainText("DH-85 報告已載入");
}
async function fillReview(page){
  await page.locator("#reviewerId").fill("reviewer-01");
  await page.locator("#evidenceRef").fill("local-review-session-01");
  await page.locator("#rationale").fill("已檢查完整播放、嘴型形狀、音素轉換及參考影片同步。");
  for(const id of ["mouthShapesReviewed","visemeTransitionsReviewed","audioVideoTimingReviewed",
    "avatarIdentityAndMeshReviewed","fullDurationReviewed"])await page.locator("#"+id).check();
}

test.setTimeout(60000);
test.beforeAll(async()=>{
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

test("DH-86 approves only after full human checklist and exports exact media/report hashes",async({page})=>{
  const fixture=Buffer.from(JSON.stringify(report()));
  const reportHash=sha256(fixture);
  const external=[];
  page.on("request",request=>{if(!request.url().startsWith(origin))external.push(request.url());});
  await openWorkbench(page,fixture);
  await fillReview(page);
  await page.locator("#submitReview").click();
  await expect(page.locator("#reviewStatus")).toContainText("HUMAN_APPROVED_FOR_REVIEWED_SESSION");
  await expect(page.locator("#exportReview")).toBeEnabled();
  const downloadPromise=page.waitForEvent("download");
  await page.locator("#exportReview").click();
  const download=await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dh86-final-performance-review-.*\\.json$/);
  const result=JSON.parse(await readFile(await download.path(),"utf8"));
  expect(result.schema).toBe("aivault.dh86.final-performance-review.v1");
  expect(result.approvalStatus).toBe("HUMAN_APPROVED_FOR_REVIEWED_SESSION");
  expect(result.releaseEligible).toBe(true);
  expect(result.comparisonReportSha256).toBe(reportHash);
  expect(result.sourceAudioSha256).toBe(AUDIO);
  expect(result.exportedGlbSha256).toBe(GLB);
  expect(result.referenceVideoSha256).toBe(VIDEO);
  expect(result.uploaded).toBe(false);
  expect(result.persisted).toBe(false);
  expect(external).toEqual([]);
});

test("DH-86 blocks approval when frame coverage and measured video drift are insufficient",async({page})=>{
  const fixture=Buffer.from(JSON.stringify(report({
    capturedReferenceFramesMs:[15_000],
    lastMeasuredVideoDriftMs:150
  })));
  await openWorkbench(page,fixture);
  await fillReview(page);
  await page.locator("#submitReview").click();
  await expect(page.locator("#reviewStatus")).toContainText("REQUIRES_MORE_EVIDENCE");
  const gates=JSON.parse(await page.locator("#gateStatus").textContent());
  expect(gates.referenceFrameCoverageMet).toBe(false);
  expect(gates.videoClockWithinTolerance).toBe(false);
  await expect(page.locator("#exportReview")).toBeEnabled();
});
