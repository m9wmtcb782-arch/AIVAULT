import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

const root = process.cwd();
let server;
let origin;

function makeWav(seconds = 1, sampleRate = 16000) {
  const count = Math.floor(seconds * sampleRate);
  const dataBytes = count * 2;
  const out = Buffer.alloc(44 + dataBytes);
  out.write("RIFF", 0); out.writeUInt32LE(36 + dataBytes, 4);
  out.write("WAVE", 8); out.write("fmt ", 12); out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(sampleRate, 24); out.writeUInt32LE(sampleRate * 2, 28);
  out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write("data", 36); out.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < count; i++) {
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 220 * i / sampleRate) * 9000), 44 + i * 2);
  }
  return out;
}

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const relative = normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g, "");
      const path = join(root, relative || "index.html");
      const body = await readFile(path);
      const extension = extname(path);
      const type = extension === ".html" ? "text/html" :
        extension === ".mjs" ? "text/javascript" :
        extension === ".json" ? "application/json" :
        extension === ".glb" ? "model/gltf-binary" : "application/octet-stream";
      res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404); res.end("Not found");
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = `http://127.0.0.1:${server.address().port}`;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("DH-59 loads the real Dark Star GLB and drives face/teeth morphs from local audio time", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));

  // Use the pinned npm package locally in CI while preserving the production CDN import URLs.
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**", async route => {
    try {
      const pathname = new URL(route.request().url()).pathname;
      const marker = "/three@0.180.0/";
      const index = pathname.indexOf(marker);
      if (index < 0) return route.fulfill({ status: 404, body: "Unknown Three.js path" });
      const relative = pathname.slice(index + marker.length);
      const path = join(root, "node_modules", "three", relative);
      const body = await readFile(path);
      const extension = extname(path);
      const contentType = extension === ".wasm" ? "application/wasm" :
        extension === ".js" ? "text/javascript" :
        "application/octet-stream";
      await route.fulfill({ status: 200, contentType, body });
    } catch {
      await route.fulfill({ status: 404, body: "Three.js asset not found" });
    }
  });

  await page.goto(`${origin}/digital-human/native-phoneme/dh59-dark-star-audio-lipsync-lab.html`);
  await expect(page.locator("#modelStatus")).toContainText("CONFIRMED", { timeout: 30000 });
  await expect(page.locator("#modelStatus")).toContainText("65／65");
  await expect(page.locator("#modelStatus")).toContainText("31／31");

  await page.locator("#loadApprovedMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("NO_APPROVED_ENTRIES");
  await expect(page.locator("#visemeMap")).toHaveValue("{}");
  await expect(page.locator("#visemeControls")).toHaveValue("{}");

  await page.locator("#loadCandidateMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("PREVIEW_ONLY_CANDIDATES_INCLUDED");
  const candidatePhoneMap = JSON.parse(await page.locator("#visemeMap").inputValue());
  const candidateControls = JSON.parse(await page.locator("#visemeControls").inputValue());
  expect(Object.keys(candidatePhoneMap)).toHaveLength(66);
  expect(candidatePhoneMap.b).toBe("bilabial_closure");
  expect(candidatePhoneMap["ɻ̩"]).toBe("retroflex_r");
  expect(candidateControls.bilabial_closure.face_mpb_up).toBe(0.8);
  expect(candidateControls.bilabial_closure.face_mpb_down).toBe(0.8);
  expect(candidateControls.bilabial_closure.teeth_mpb).toBe(0.8);

  await expect(page.locator("#calibrationPanel")).toBeVisible();
  await page.locator("#calibrationProfile").selectOption("bilabial_closure");
  const firstCalibrationSlider = page.locator("#calibrationControls input[type=range]").first();
  await firstCalibrationSlider.evaluate(element => {
    element.value = "0.33";
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect(page.locator("#calibrationStatus")).toContainText("DRAFT_NOT_APPROVED");
  await expect(firstCalibrationSlider).toHaveValue("0.33");
  await page.locator("#resetCalibrationProfile").click();
  await expect(firstCalibrationSlider).toHaveValue("0.8");
  await page.locator("#exportCalibrationDraft").click();
  await expect(page.locator("#calibrationStatus")).toContainText("DRAFT_NOT_APPROVED");

  const wav = makeWav();
  const audioHash = createHash("sha256").update(wav).digest("hex");
  const annotation = {
    schemaVersion: "1.0.0",
    audio: { sha256: audioHash, durationMs: 1000 },
    annotation: {
      units: [
        { id: "u1", startMs: 0, endMs: 500, text: "a", phone: "AA", tone: 1, confidence: 1 },
        { id: "u2", startMs: 500, endMs: 1000, text: "i", phone: "I", tone: 1, confidence: 1 }
      ]
    }
  };

  await page.locator("#audioFile").setInputFiles({
    name: "synthetic-220hz.wav",
    mimeType: "audio/wav",
    buffer: wav
  });
  await expect(page.locator("#audioInfo")).toContainText("1000 ms", { timeout: 15000 });
  await page.locator("#annotationFile").setInputFiles({
    name: "dh40-annotations.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(annotation))
  });
  await expect(page.locator("#phones")).toHaveValue(/AA/);

  await page.locator("#visemeMap").fill(JSON.stringify({ AA: "AA", I: "I" }));
  await page.locator("#visemeControls").fill(JSON.stringify({
    AA: { face_ao_a: 1, teeth_ao_a: 1 },
    I: { face_td_i: 1, teeth_td_i: 1 }
  }));
  await page.locator("#prepare").click();
  await expect(page.locator("#pipelineStatus")).toContainText("MANUAL_UNVERIFIED｜DH-55→DH-56 facial controls→DH-57→DH-58→DH-59", { timeout: 15000 });

  await page.evaluate(() => {
    const audio = document.querySelector("#audio");
    audio.currentTime = 0.6;
    audio.dispatchEvent(new Event("seeked"));
  });
  await expect(page.locator("#syncStatus")).toContainText("face_TD_I=1.00", { timeout: 10000 });
  await expect(page.locator("#syncStatus")).toContainText("teeth_TD_I=1.00");
  await expect(page.locator("#syncStatus")).toContainText("face_AO_A=0.00");
  await expect(page.locator("#syncStatus")).toContainText("teeth_AO_A=0.00");

  // Reload candidate profiles explicitly, then exercise the DH-60 coarticulation path.
  await page.locator("#loadCandidateMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("PREVIEW_ONLY_CANDIDATES_INCLUDED");
  await page.locator("#phones").fill(JSON.stringify([
    { phone: "b", status: "resolved", startMs: 100, endMs: 300, meanScore: 0.9 },
    { phone: "a", status: "resolved", startMs: 300, endMs: 600, meanScore: 0.9 },
    { phone: "u", status: "resolved", startMs: 600, endMs: 800, meanScore: 0.9 }
  ]));
  await page.locator("#useCoarticulation").check();
  await page.locator("#prepare").click();
  await expect(page.locator("#pipelineStatus")).toContainText("PREVIEW_ONLY_CANDIDATES｜DH-55→DH-60 coarticulation→DH-57", { timeout: 15000 });
  await expect(page.locator("#pipelineStatus")).toContainText("DH-60 transition frames：");
  await page.evaluate(() => {
    const audio = document.querySelector("#audio");
    audio.currentTime = 0.3;
    audio.dispatchEvent(new Event("seeked"));
  });
  await expect(page.locator("#syncStatus")).toContainText("frame=9", { timeout: 10000 });

  expect(requests.some(url => /supabase|storage\\.googleapis|api\\./i.test(url))).toBe(false);
});



test("DH-48 phone-level candidate profiles drive real Dark Star GLB morph arrays through DH-59", async ({ page }) => {
  test.setTimeout(60000);
  page.on("console", message => { if (message.type() === "error") console.log("BROWSER_CONSOLE_ERROR", message.text()); });
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**", async route => {
    try {
      const pathname = new URL(route.request().url()).pathname;
      const marker = "/three@0.180.0/";
      const index = pathname.indexOf(marker);
      if (index < 0) return route.fulfill({ status: 404, body: "Unknown Three.js path" });
      const relative = pathname.slice(index + marker.length);
      const path = join(root, "node_modules", "three", relative);
      const body = await readFile(path);
      const extension = extname(path);
      const contentType = extension === ".wasm" ? "application/wasm" : extension === ".js" ? "text/javascript" : "application/octet-stream";
      await route.fulfill({ status: 200, contentType, body });
    } catch {
      await route.fulfill({ status: 404, body: "Three.js asset not found" });
    }
  });
  await page.goto(`${origin}/digital-human/native-phoneme/dh48-dh56-candidate-preview-smoke.html`);
  const result = await page.evaluate(() => window.runDH48CandidatePreview());
  expect(result.status).toBe("PASS_REAL_GLB_MORPH_ARRAYS_CANDIDATE_PREVIEW_ONLY");
  expect(result.previewOnly).toBe(true);
  expect(result.productionEligible).toBe(false);
  expect(result.resolvedNodeCount).toBe(2);
  expect(result.verifiedBindingCount).toBe(27);
  expect(result.faceMorphTargetCount).toBe(65);
  expect(result.teethMorphTargetCount).toBe(31);
  expect(result.samples.map(sample => sample.phone)).toEqual(["g", "h", "sh", "s"]);
  for (const sample of result.samples) {
    expect(sample.faceWeight).toBeCloseTo(sample.expected, 5);
    expect(sample.teethWeight).toBeCloseTo(sample.expected, 5);
  }
});

test("DH-62 blocks approval without a matching DH-39 corpus sample", async ({ page }) => {
  page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**", async route => {
    try {
      const pathname = new URL(route.request().url()).pathname;
      const marker = "/three@0.180.0/";
      const index = pathname.indexOf(marker);
      if (index < 0) return route.fulfill({ status: 404, body: "Unknown Three.js path" });
      const relative = pathname.slice(index + marker.length);
      const path = join(root, "node_modules", "three", relative);
      const body = await readFile(path);
      const extension = extname(path);
      const contentType = extension === ".wasm" ? "application/wasm" :
        extension === ".js" ? "text/javascript" : "application/octet-stream";
      await route.fulfill({ status: 200, contentType, body });
    } catch {
      await route.fulfill({ status: 404, body: "Three.js asset not found" });
    }
  });

  await page.goto(`${origin}/digital-human/native-phoneme/dh62-mandarin-profile-review-workbench.html`);
  await expect(page.locator("#modelStatus")).toContainText("CONFIRMED", { timeout: 30000 });
  await expect(page.locator("#corpusSample")).toBeDisabled();
  await expect(page.locator("#corpusSample")).toContainText("目前沒有 DH-39 corpus sample");
  await page.locator("#phone").selectOption("b");
  await page.locator("#profile").selectOption("bilabial_closure");
  const wav = makeWav();
  await page.locator("#evidenceAudio").setInputFiles({
    name: "dh62-review-fixture.wav", mimeType: "audio/wav", buffer: wav
  });
  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("PREVIEW_REQUIRED_BEFORE_APPROVAL");
  await page.locator("#preview").click();
  await expect(page.locator("#profileStatus")).toContainText("PREVIEW ONLY");
  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("DH62_DH39_CORPUS_SAMPLE_REQUIRED");
  await expect(page.locator("#summary")).toContainText("approved：0");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#export").click();
  const download = await downloadPromise;
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  expect(exported.mappingStatus).toBe("CANDIDATE_NOT_APPROVED");
  expect(exported.entries.every(entry => entry.status === "candidate")).toBe(true);
});
