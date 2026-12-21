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
let server;
let origin;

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
  origin = "http://127.0.0.1:" + server.address().port;
});

test.afterAll(async () => {
  if (server) await new Promise(resolve => server.close(resolve));
});

test("DH-65 applies closed/open/rounded poses and continuous transitions to the real Dark Star GLB", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));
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
        extension === ".js" ? "text/javascript" : "application/octet-stream";
      await route.fulfill({ status: 200, contentType, body });
    } catch {
      await route.fulfill({ status: 404, body: "Three.js asset not found" });
    }
  });

  await page.goto(origin + "/digital-human/native-phoneme/dh65-real-model-visual-validation.html");
  await expect(page.locator("#modelStatus")).toContainText("CONFIRMED", { timeout: 30000 });
  await expect(page.locator("#modelStatus")).toContainText("65／65");
  await expect(page.locator("#modelStatus")).toContainText("31／31");
  await expect(page.locator("#validationStatus")).toContainText("CONTINUITY_CHECK_PASSED_SYNTHETIC_ONLY");
  await expect(page.locator("#stage")).toHaveAttribute("data-continuity-passed", "true");

  const stage = page.locator("#stage");
  await page.locator("#previewClosed").click();
  await expect(stage).toHaveAttribute("data-active-profile", "bilabial_closure");
  expect(Number(await stage.getAttribute("data-face-mpb-up"))).toBeGreaterThan(0.75);

  await page.locator("#previewOpen").click();
  await expect(stage).toHaveAttribute("data-active-profile", "vowel_a");
  expect(Number(await stage.getAttribute("data-face-mouth-open"))).toBeGreaterThan(0.8);

  await page.locator("#previewSibilant").click();
  await expect(stage).toHaveAttribute("data-active-profile", "sibilant");

  await page.locator("#previewRoundO").click();
  await expect(stage).toHaveAttribute("data-active-profile", "vowel_o");
  expect(Number(await stage.getAttribute("data-face-uh-oo"))).toBeGreaterThan(0.8);

  await page.locator("#previewRoundU").click();
  await expect(stage).toHaveAttribute("data-active-profile", "vowel_u");
  expect(Number(await stage.getAttribute("data-face-uw-u"))).toBeGreaterThan(0.8);

  await page.locator("#runSequence").click();
  await expect(page.locator("#sequenceStatus")).toContainText("COMPLETED", { timeout: 12000 });
  expect(Number(await stage.getAttribute("data-applied-node-count"))).toBe(2);
  expect(Number(await stage.getAttribute("data-applied-morph-weight-count"))).toBe(96);
  expect(Number(await stage.getAttribute("data-max-frame-delta"))).toBeLessThanOrEqual(0.2);
  expect(requests.some(url => /supabase|storage\.googleapis|api\.openai/i.test(url))).toBe(false);
});


function dh67ModelFixture() {
  const inputSize = 46, hiddenSize = 2;
  const direction = () => ({
    inputKernel: new Array(hiddenSize * 3 * inputSize).fill(0),
    recurrentKernel: new Array(hiddenSize * 3 * hiddenSize).fill(0),
    inputBias: new Array(hiddenSize * 3).fill(0),
    recurrentBias: new Array(hiddenSize * 3).fill(0)
  });
  return {
    schema: DH46_MODEL_SCHEMA,
    version: "dh67-browser-smoke-synthetic",
    inputSize, hiddenSize,
    labels: [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])],
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(), backward: direction(),
    outputKernel: new Array(2 * hiddenSize * 2).fill(0),
    outputBias: [2, 0],
    weightsSource: "SYNTHETIC_BROWSER_SMOKE_FIXTURE",
    trainedWeightsVerified: false,
    training: {
      schema: DH47_TRAINING_SCHEMA,
      trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW",
      weightsPersisted: false,
      speakerIds: { train: ["speaker-a"], validation: ["speaker-b"], test: ["speaker-c"] },
      sourceSampleIds: ["sample-a"],
      sourceAudioSha256: ["a".repeat(64)]
    }
  };
}
function dh67WavFixture(durationMs = 21_000, sampleRate = 16_000) {
  const samples = Math.round(durationMs * sampleRate / 1000);
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0); buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8); buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34); buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const value = 0.3 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return buffer;
}

test("DH-67 runs local 21-second audio through two chunks and returns review-only candidates", async ({ page }) => {
  const exported = await exportDH48Checkpoint(dh67ModelFixture(), { cryptoProvider: webcrypto });
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto(origin + "/digital-human/native-phoneme/dh67-local-full-song-inference.html");
  await page.locator("#checkpoint").setInputFiles({
    name: "synthetic-dh48-checkpoint.json",
    mimeType: "application/json",
    buffer: Buffer.from(exported.checkpoint)
  });
  await page.locator("#audio").setInputFiles({
    name: "synthetic-21s.wav",
    mimeType: "audio/wav",
    buffer: dh67WavFixture()
  });
  await page.locator("#rightsSource").selectOption("original_recording");
  await page.locator("#evidenceRef").fill("synthetic-browser-fixture-not-production-evidence");
  await page.locator("#usageScope").fill("inference evaluation");
  await page.locator("#rightsConfirmed").check();
  await page.locator("#consentConfirmed").check();
  await expect(page.locator("#run")).toBeDisabled();
  await page.locator("#rightsType").selectOption("original_recording");
  await page.locator("#rightsEvidenceRef").fill("synthetic-browser-test-evidence");
  await page.locator("#usageScope").selectOption("inference");
  await page.locator("#rightsConfirmed").check();
  await page.locator("#consentConfirmed").check();
  await expect(page.locator("#run")).toBeEnabled();
  await page.locator("#run").click();
  await expect(page.locator("#status")).toContainText("未上傳、未持久化", { timeout: 30000 });
  await expect(page.locator("#metrics")).toContainText("分段：2");
  await expect(page.locator("#metrics")).toContainText("候選片段：1");
  await expect(page.locator("#candidateRows")).toContainText("a");
  const report = JSON.parse(await page.locator("#report").textContent());
  expect(report.schema).toBe("aivault.dh67.local-full-song-candidates.v1");
  expect(report.summary.chunkCount).toBe(2);
  expect(report.segments[0].candidatePhone).toBe("a");
  expect(report.segments[0].candidateTone).toBe(1);
  expect(report.segments[0].status).toBe("candidate");
  expect(report.segments[0].reviewRequired).toBe(true);
  expect(report.automaticAlignment).toBe(false);
  expect(report.uploaded).toBe(false);
  expect(report.persisted).toBe(false);
  expect(requests.some(url => /supabase|storage\\.googleapis|api\\.openai/i.test(url))).toBe(false);
});
