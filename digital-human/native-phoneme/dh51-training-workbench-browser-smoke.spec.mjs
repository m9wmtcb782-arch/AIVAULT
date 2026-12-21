import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

const root = process.cwd();
let server;
let origin;

function makeWav(seconds, sampleRate, frequency) {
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
    const envelope = 0.18 + 0.04 * Math.sin(2 * Math.PI * 3 * i / sampleRate);
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / sampleRate) * envelope * 32767), 44 + i * 2);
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
        extension === ".json" ? "application/json" : "application/octet-stream";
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

test("DH-51 trains a local CPU GRU from three rights-cleared synthetic speakers and exports a DH-48 checkpoint", async ({ page }) => {
  test.setTimeout(120000);
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto(`${origin}/digital-human/native-phoneme/dh51-training-workbench.html`);

  const sampleRate = await page.evaluate(async () => {
    const context = new AudioContext();
    const rate = context.sampleRate;
    await context.close();
    return rate;
  });
  expect([44100, 48000]).toContain(sampleRate);

  const samples = [];
  for (let i = 1; i <= 3; i++) {
    const sampleId = `sample-00${i}`;
    const wav = makeWav(1, sampleRate, 170 + i * 70);
    const sha256 = createHash("sha256").update(wav).digest("hex");
    samples.push({
      schemaVersion: "1.0.0",
      sampleId,
      audio: { sha256, durationMs: 1000, sampleRateHz: sampleRate, channels: 1, container: "wav" },
      rights: {
        basis: "original_recording",
        evidenceRef: "synthetic-fixture-generated-by-playwright",
        usageScope: "training,evaluation",
        consentConfirmed: true
      },
      recording: {
        language: "zh-TW",
        speakerId: `synthetic-speaker-00${i}`,
        mode: "speech",
        recordedOn: "2026-12-01"
      },
      transcript: { text: "啊一" },
      annotation: {
        status: "approved",
        units: [
          { startMs: 0, endMs: 500, text: "啊", phone: "a", tone: 1, confidence: 1 },
          { startMs: 500, endMs: 1000, text: "一", phone: "i", tone: 2, confidence: 1 }
        ],
        provenance: {
          annotatorId: "synthetic-test-annotator",
          annotatedOn: "2026-12-02",
          reviewerId: "synthetic-test-reviewer",
          reviewedOn: "2026-12-03"
        }
      }
    });
    samples[i - 1].__wav = wav;
  }
  const manifest = {
    schemaVersion: "1.0.0",
    datasetId: "dh51-synthetic-browser-smoke",
    createdAt: "2026-12-01T00:00:00.000Z",
    samples: samples.map(({ __wav, ...sample }) => sample)
  };

  await page.locator("#manifest").setInputFiles({
    name: "dh39-synthetic-corpus.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(manifest))
  });
  await page.locator("#audioFiles").setInputFiles(samples.map(sample => ({
    name: sample.sampleId + ".wav",
    mimeType: "audio/wav",
    buffer: sample.__wav
  })));

  await expect(page.locator("#fileStatus")).toContainText("合格訓練樣本 3 筆", { timeout: 15000 });
  await expect(page.locator("#fileStatus")).toContainText("不同匿名說話者 3 位");
  await expect(page.locator("#train")).toBeEnabled();

  await page.locator("#hidden").fill("2");
  await page.locator("#epochs").fill("1");
  await page.locator("#rate").fill("0.01");
  await page.locator("#train").click();
  await expect(page.locator("#status")).toContainText("訓練完成", { timeout: 90000 });
  await expect(page.locator("#metrics")).toContainText("測試影格");
  await expect(page.locator("#metrics")).toContainText("類別：2");
  await expect(page.locator("#download")).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#download").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^aivault-dh48-[a-f0-9]{12}\.json$/);
  const checkpointPath = await download.path();
  const checkpoint = JSON.parse(await readFile(checkpointPath, "utf8"));
  expect(checkpoint.schema).toBe("aivault.dh48.model-checkpoint.v1");
  expect(checkpoint.digestAlgorithm).toBe("SHA-256");
  expect(checkpoint.digest).toMatch(/^[a-f0-9]{64}$/);
  expect(checkpoint.payload.provenance.weightsVerified).toBe(false);
  expect(checkpoint.payload.model.training.weightsPersisted).toBe(false);
  expect(checkpoint.payload.model.training.sourceSampleIds.length).toBe(checkpoint.payload.model.training.speakerIds.train.length);
  expect(checkpoint.payload.model.training.sourceAudioSha256).toHaveLength(checkpoint.payload.model.training.sourceSampleIds.length);
  expect(checkpoint.payload.model.training.speakerIds.train.length).toBeGreaterThan(0);
  expect(checkpoint.payload.model.training.speakerIds.validation.length).toBeGreaterThan(0);
  expect(checkpoint.payload.model.training.speakerIds.test.length).toBeGreaterThan(0);

  // Reuse the freshly trained checkpoint in the actual DH-59 browser lab.
  await page.route("https://cdn.jsdelivr.net/npm/three@0.180.0/**", async route => {
    const url = new URL(route.request().url());
    const marker = "/three@0.180.0/";
    const markerIndex = url.pathname.indexOf(marker);
    if (markerIndex < 0) return route.abort();
    const relative = url.pathname.slice(markerIndex + marker.length);
    const assetPath = join(root, "node_modules", "three", relative);
    const body = await readFile(assetPath);
    await route.fulfill({
      status: 200,
      headers: { "content-type": relative.endsWith(".wasm") ? "application/wasm" : "text/javascript" },
      body
    });
  });
  const checkpointBytes = await readFile(checkpointPath);
  const firstAudioSha256 = createHash("sha256").update(samples[0].__wav).digest("hex");
  await page.goto(`${origin}/digital-human/native-phoneme/dh59-dark-star-audio-lipsync-lab.html`);
  await expect(page.locator("#modelStatus")).toContainText("CONFIRMED", { timeout: 30000 });
  await page.locator("#audioFile").setInputFiles({
    name: "sample-001.wav", mimeType: "audio/wav", buffer: samples[0].__wav
  });
  await page.locator("#checkpointFile").setInputFiles({
    name: "trained-dh48-checkpoint.json", mimeType: "application/json", buffer: checkpointBytes
  });
  await expect(page.locator("#inferAudio")).toBeEnabled();
  await page.locator("#inferAudio").click();
  await expect(page.locator("#inferenceStatus")).toContainText("DH-63 候選", { timeout: 90000 });
  const candidateSet = JSON.parse(await page.locator("#candidateSegments").inputValue());
  expect(candidateSet.schema).toBe("aivault.dh63.phone-segment-candidates.v1");
  expect(candidateSet.sourceAudioSha256).toBe(firstAudioSha256);
  expect(candidateSet.frameCount).toBeGreaterThan(0);
  expect(candidateSet.segments.length).toBeGreaterThan(0);
  expect(candidateSet.autoAligned).toBe(false);
  expect(candidateSet.humanReviewRequired).toBe(true);
  expect(candidateSet.segments.every(segment => segment.status === "candidate" && segment.reviewRequired === true)).toBe(true);
  expect(candidateSet.segments.every(segment => !Object.hasOwn(segment, "phone") && !Object.hasOwn(segment, "tone"))).toBe(true);
  await expect(page.locator("#phones")).toHaveValue("[]");

  const externalRequests = requests.filter(url => !url.startsWith(origin));
  expect(externalRequests.every(url => url.startsWith("https://cdn.jsdelivr.net/npm/three@0.180.0/"))).toBe(true);
});
