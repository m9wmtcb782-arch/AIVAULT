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
  await page.locator("#previewCandidateMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("PREVIEW_ONLY_CANDIDATES_INCLUDED");
  await expect(page.locator("#visemeMap")).toHaveValue(/bilabial_closure/);
  await expect(page.locator("#visemeControls")).toHaveValue(/face_mpb_up/);

  await page.locator("#loadApprovedMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("NO_APPROVED_ENTRIES");
  await expect(page.locator("#visemeMap")).toHaveValue("{}");

  await page.locator("#previewCandidateMap").click();
  await expect(page.locator("#mappingStatus")).toContainText("PREVIEW_ONLY_CANDIDATES_INCLUDED");
  await expect(page.locator("#visemeMap")).toHaveValue(/bilabial_closure/);
  await expect(page.locator("#visemeControls")).toHaveValue(/face_mpb_up/);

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
  await expect(page.locator("#pipelineStatus")).toContainText("DH-55→DH-56→DH-57→DH-58→DH-59", { timeout: 15000 });

  await page.evaluate(() => {
    const audio = document.querySelector("#audio");
    audio.currentTime = 0.6;
    audio.dispatchEvent(new Event("seeked"));
  });
  await expect(page.locator("#syncStatus")).toContainText("face_TD_I=1.00", { timeout: 10000 });
  await expect(page.locator("#syncStatus")).toContainText("teeth_TD_I=1.00");
  await expect(page.locator("#syncStatus")).toContainText("face_AO_A=0.00");
  await expect(page.locator("#syncStatus")).toContainText("teeth_AO_A=0.00");

  expect(requests.some(url => /supabase|storage\\.googleapis|api\\./i.test(url))).toBe(false);
});


test("DH-62 requires review evidence, downgrades approvals after profile edits, and exports approved-only mapping", async ({ page }) => {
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
  await page.locator("#phone").selectOption("b");
  await page.locator("#profile").selectOption("bilabial_closure");
  await page.locator("#reviewer").fill("CI fixture reviewer");
  await page.locator("#evidenceRef").fill("CI synthetic audio fixture");
  const wav = makeWav();
  const audioHash = createHash("sha256").update(wav).digest("hex");
  await page.locator("#evidenceAudio").setInputFiles({
    name: "dh62-review-fixture.wav", mimeType: "audio/wav", buffer: wav
  });

  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("PREVIEW_REQUIRED_BEFORE_APPROVAL");
  await page.locator("#preview").click();
  await expect(page.locator("#profileStatus")).toContainText("PREVIEW ONLY");
  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("APPROVAL_EVIDENCE_INCOMPLETE");
  await page.locator("#rights").check();
  await page.locator("#consent").check();
  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("APPROVED: b");
  await expect(page.locator("#summary")).toContainText("approved：1");

  const weights = JSON.parse(await page.locator("#weights").inputValue());
  weights.face_mpb_up = 0.7;
  await page.locator("#weights").fill(JSON.stringify(weights, null, 2));
  await page.locator("#saveProfile").click();
  await expect(page.locator("#summary")).toContainText("approved：0");
  await expect(page.locator("#summary")).toContainText("candidate：66");

  await page.locator("#preview").click();
  await page.locator("#approve").click();
  await expect(page.locator("#reviewStatus")).toContainText("APPROVED: b");
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#export").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("dh56-mandarin-darkstar-reviewed-map.json");
  const exported = JSON.parse(await readFile(await download.path(), "utf8"));
  const approved = exported.entries.filter(entry => entry.status === "approved");
  expect(approved).toHaveLength(1);
  expect(approved[0].phone).toBe("b");
  expect(approved[0].evidenceAudioSha256).toBe(audioHash);
  expect(approved[0].rightsConfirmed).toBe(true);
  expect(approved[0].consentConfirmed).toBe(true);
});
