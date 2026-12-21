import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";

const root = process.cwd();
let server;
let origin;

function wavFixture() {
  const sampleRate = 16_000, frames = sampleRate;
  const bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(36 + frames * 2, 4);
  bytes.write("WAVE", 8); bytes.write("fmt ", 12); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const value = 0.15 * Math.sin(2 * Math.PI * 180 * i / sampleRate);
    bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return bytes;
}
function corpusManifest(audioBytes) {
  const audioHash = createHash("sha256").update(audioBytes).digest("hex");
  return {
    schemaVersion: "1.0.0",
    datasetId: "dh71-browser-fixture",
    createdAt: "2026-12-20T00:00:00.000Z",
    samples: [{
      schemaVersion: "1.0.0",
      sampleId: "dh71-sample-b-001",
      audio: {
        sha256: audioHash,
        durationMs: 1_000,
        sampleRateHz: 16_000,
        channels: 1,
        container: "wav"
      },
      rights: {
        basis: "original_recording",
        evidenceRef: "fixture-rights-evidence",
        usageScope: "digital-human-viseme-calibration",
        consentConfirmed: true
      },
      recording: {
        language: "cmn-Hant-TW",
        speakerId: "spk-dh71-001",
        mode: "singing",
        recordedOn: "2026-12-20"
      },
      transcript: { text: "爸爸" },
      annotation: {
        status: "approved",
        units: [{
          startMs: 0, endMs: 250, text: "爸", phone: "b", tone: 4, confidence: 0.9
        }],
        provenance: {
          annotatorId: "annotator-dh71",
          annotatedOn: "2026-12-20",
          reviewerId: "reviewer-dh71",
          reviewedOn: "2026-12-20"
        }
      }
    }]
  };
}

test.setTimeout(45000);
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
  origin = "http://127.0.0.1:" + server.address().port;
});
test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("DH-71 loads the local map, verifies corpus/audio, blocks unsupported approval and exports human rejection", async ({ page }) => {
  const external = [];
  page.on("request", request => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("blob:")) external.push(request.url());
  });
  await page.goto(origin + "/digital-human/native-phoneme/dh71-viseme-evidence-workbench.html");
  await expect(page.locator("#phoneSelect")).toBeEnabled();
  await expect(page.locator("#phoneSelect option")).toHaveCount(66);
  await expect(page.locator("#profilePreview")).toContainText("face_mpb_up");

  const audio = wavFixture();
  const manifest = corpusManifest(audio);
  await page.locator("#corpusFile").setInputFiles({
    name: "dh39-manifest.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(manifest))
  });
  await expect(page.locator("#sampleSelect")).toBeEnabled();
  await expect(page.locator("#sampleStatus")).toContainText("Manifest 通過 DH-39 結構驗證");
  await expect(page.locator("#reviewerId")).toHaveValue("reviewer-dh71");

  await page.locator("#audioFile").setInputFiles({
    name: "dh71-fixture.wav",
    mimeType: "audio/wav",
    buffer: audio
  });
  await expect(page.locator("#audioHash")).toContainText("與 DH-39 樣本相符");

  await page.locator("#decision").selectOption("approve");
  await page.locator("#rationale").fill("測試：尚未載入影片，不能核准。");
  await page.locator("#rightsConfirmed").check();
  await page.locator("#consentConfirmed").check();
  await page.locator("#saveDecision").click();
  await expect(page.locator("#resultStatus")).toContainText("核准需要本機參考影片");

  await page.locator("#decision").selectOption("reject");
  await page.locator("#rationale").fill("合成測試：候選映射不予採用。");
  await page.locator("#saveDecision").click();
  await expect(page.locator("#resultStatus")).toContainText("rejected：1");
  await expect(page.locator("#resultStatus")).toContainText("pending：65");
  await expect(page.locator("#exportButton")).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#exportButton").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^dh70-reviewed-mapping-.*\.json$/);
  expect(external).toEqual([]);
});
