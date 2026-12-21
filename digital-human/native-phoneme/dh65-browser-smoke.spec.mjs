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


function dh67WorkbenchModelFixture() {
  const inputSize = 46, hiddenSize = 2;
  const direction = () => ({
    inputKernel: new Array(hiddenSize * 3 * inputSize).fill(0),
    recurrentKernel: new Array(hiddenSize * 3 * hiddenSize).fill(0),
    inputBias: new Array(hiddenSize * 3).fill(0),
    recurrentBias: new Array(hiddenSize * 3).fill(0)
  });
  return {
    schema: DH46_MODEL_SCHEMA, version: "dh67-browser-fixture", inputSize, hiddenSize,
    labels: [JSON.stringify(["a", 1]), JSON.stringify(["i", 2])],
    normalization: { mean: new Array(inputSize).fill(0), scale: new Array(inputSize).fill(1) },
    forward: direction(), backward: direction(),
    outputKernel: new Array(2 * hiddenSize * 2).fill(0), outputBias: [1, 0],
    weightsSource: "AIVAULT_DH47_CPU_TRAINER", trainedWeightsVerified: false,
    training: {
      schema: DH47_TRAINING_SCHEMA,
      trainingStatus: "TRAINED_IN_MEMORY_REQUIRES_EXTERNAL_REVIEW",
      weightsPersisted: false,
      speakerIds: { train: ["fixture-train"], validation: ["fixture-validation"], test: ["fixture-test"] },
      sourceSampleIds: ["fixture-sample"],
      sourceAudioSha256: ["a".repeat(64)]
    }
  };
}
function dh67WorkbenchWavFixture() {
  const sampleRate = 16_000, frames = sampleRate * 2;
  const bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(36 + frames * 2, 4);
  bytes.write("WAVE", 8); bytes.write("fmt ", 12); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) {
    const value = 0.25 * Math.sin(2 * Math.PI * 220 * i / sampleRate);
    bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return bytes;
}

test("DH-67 imports a verified DH-48 checkpoint and runs local candidate inference with rights gate", async ({ page }) => {
  test.setTimeout(60000);
  const checkpoint = (await exportDH48Checkpoint(dh67WorkbenchModelFixture(), {
    cryptoProvider: webcrypto
  })).checkpoint;
  const external = [];
  page.on("request", request => {
    if (!request.url().startsWith(origin)) external.push(request.url());
  });
  await page.goto(origin + "/digital-human/native-phoneme/dh67-long-audio-workbench.html");
  await page.locator("#modelFile").setInputFiles({
    name: "fixture-dh48.json", mimeType: "application/json", buffer: Buffer.from(checkpoint)
  });
  await expect(page.locator("#modelStatus")).toContainText("檢查點完整性通過");
  await page.locator("#audioFile").setInputFiles({
    name: "fixture.wav", mimeType: "audio/wav", buffer: dh67WorkbenchWavFixture()
  });
  await page.locator("#evidenceRef").fill("synthetic-browser-test-fixture");
  await page.locator("#rightsConfirmed").check();
  await page.locator("#consentConfirmed").check();
  await expect(page.locator("#runButton")).toBeEnabled();
  await page.locator("#runButton").click();
  await expect(page.locator("#resultStatus")).toContainText("CANDIDATE_ONLY", { timeout: 20000 });
  await expect(page.locator("#candidateRows tr").first()).toBeVisible();
  await expect(page.locator("#report")).toContainText("NOT_VERIFIED");
  await expect(page.locator("#downloadButton")).toBeEnabled();
  expect(external).toEqual([]);
});
