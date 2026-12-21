import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { createDH69ReviewedMorphTimeline } from "./dh69-reviewed-phoneme-to-morph-pipeline.mjs";

const [candidateMap, bindingManifest, modelManifest] = await Promise.all([
  readFile(new URL("./dh56-mandarin-darkstar-candidate-map.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("./dh57-dark-star-channel-bindings.json", import.meta.url), "utf8").then(JSON.parse),
  readFile(new URL("./dh57-dark-star-model-manifest.json", import.meta.url), "utf8").then(JSON.parse)
]);

const root = process.cwd();
let server, origin;

function wavFixture() {
  const sampleRate = 16000, frames = sampleRate;
  const bytes = Buffer.alloc(44 + frames * 2);
  bytes.write("RIFF", 0); bytes.writeUInt32LE(36 + frames * 2, 4);
  bytes.write("WAVE", 8); bytes.write("fmt ", 12); bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24); bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36); bytes.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) bytes.writeInt16LE(Math.round(0.1 * Math.sin(2 * Math.PI * 220 * i / sampleRate) * 32767), 44 + i * 2);
  return bytes;
}

test.beforeAll(async () => {
  server = createServer(async (req, res) => {
    try {
      const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
      const relative = normalize(pathname).replace(/^([/\\\\]|\\.\\.(?:[/\\\\]|$))+/g, "");
      const path = join(root, relative);
      const body = await readFile(path);
      const extension = extname(path);
      res.writeHead(200, { "content-type": extension === ".html" ? "text/html" : extension === ".mjs" ? "text/javascript" : "application/octet-stream" });
      res.end(body);
    } catch { res.writeHead(404); res.end("Not found"); }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
});

test.afterAll(async () => { if (server) await new Promise(resolve => server.close(resolve)); });

test("DH-72 verifies source audio hash and exports a human-reviewed partial DH-68 result locally", async ({ page }) => {
  const external = [];
  page.on("request", request => { if (!request.url().startsWith(origin) && !request.url().startsWith("blob:")) external.push(request.url()); });
  const wav = wavFixture();
  const sha = createHash("sha256").update(wav).digest("hex");
  const candidate = {
    schema: "aivault.dh67.long-audio-candidate-inference.v1",
    sourceAudioSha256: sha,
    durationMs: 1000,
    approvalStatus: "CANDIDATE_ONLY",
    humanReviewRequired: true,
    automaticAlignment: false,
    transcriptGenerated: false,
    uploaded: false,
    persisted: false,
    rightsEvidence: {
      sourceType: "explicit_consent",
      evidenceRef: "synthetic-browser-consent-fixture",
      rightsConfirmed: true,
      consentConfirmed: true,
      usageScope: "singing inference and evaluation"
    },
    merged: { segments: [
      { status: "candidate", reviewRequired: true, approved: false, candidatePhone: "a", candidateTone: 1, startMs: 100, endMs: 400, meanConfidence: 0.8, reviewState: "requires_review", chunkIndices: [0] },
      { status: "candidate", reviewRequired: true, approved: false, candidatePhone: null, candidateTone: null, startMs: 500, endMs: 800, meanConfidence: 0.3, reviewState: "abstained", chunkIndices: [0] }
    ]}
  };
  await page.goto(origin + "/digital-human/native-phoneme/dh72-human-review-workbench.html");
  await page.locator("#candidateFile").setInputFiles({
    name: "dh67-candidate.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(candidate))
  });
  await page.locator("#audioFile").setInputFiles({ name: "source.wav", mimeType: "audio/wav", buffer: wav });
  await expect(page.locator("#loadStatus")).toContainText("來源雜湊與音訊長度均相符");
  await page.locator("#reviewer").fill("Synthetic QA Reviewer");
  await page.locator("#evidenceRef").fill("synthetic-review-evidence");
  const rows = page.locator("#rows tr");
  await expect(rows).toHaveCount(2);
  await expect(page.locator("#exportButton")).toBeDisabled();
  await rows.nth(0).locator("button").click();
  await expect.poll(() => page.locator("#audio").evaluate(audio => audio.paused), { timeout: 3000 }).toBe(true);
  expect(await page.locator("#audio").evaluate(audio => audio.currentTime)).toBeGreaterThanOrEqual(0.39);
  expect(await page.locator("#audio").evaluate(audio => audio.currentTime)).toBeLessThanOrEqual(0.41);
  const first = rows.nth(0);
  await first.locator("select").selectOption("approve");
  await expect(page.locator("#exportButton")).toBeDisabled();
  const firstInputs = first.locator("input");
  await firstInputs.nth(2).fill("a");
  await firstInputs.nth(3).fill("a");
  await firstInputs.nth(4).fill("1");
  await firstInputs.nth(5).fill("啊");
  await firstInputs.nth(6).fill("syllable-1");
  const second = rows.nth(1);
  await second.locator("select").selectOption("reject");
  await second.locator("input").last().fill("synthetic fixture intentionally rejected");
  await expect(page.locator("#exportButton")).toBeEnabled();
  await page.locator("#exportButton").click();
  await expect(page.locator("#reviewStatus")).toContainText("human_reviewed_partial");
  await expect(page.locator("#report")).toContainText('"exportable": true');
  await expect(page.locator("#downloadButton")).toBeEnabled();
  await page.locator("#reviewMethod").selectOption("waveform");
  await expect(page.locator("#downloadButton")).toBeDisabled();
  await expect(page.locator("#report")).toContainText("內容已變更");
  await page.locator("#exportButton").click();
  await expect(page.locator("#downloadButton")).toBeEnabled();
  const downloadPromise = page.waitForEvent("download");
  await page.locator("#downloadButton").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain("aivault-dh68-human-reviewed-");
  const downloadPath = await download.path();
  const exportedDH68 = JSON.parse(await readFile(downloadPath, "utf8"));
  expect(exportedDH68.schema).toBe("aivault.dh68.human-reviewed-phoneme-timeline.v1");
  expect(() => createDH69ReviewedMorphTimeline({
    dh68Result: exportedDH68, mappingSet: candidateMap, bindingManifest, modelManifest
  })).toThrow(/DH69_PARTIAL_ALIGNMENT_REQUIRES_EXPLICIT_ALLOW/);
  const downstream = createDH69ReviewedMorphTimeline({
    dh68Result: exportedDH68, mappingSet: candidateMap, bindingManifest, modelManifest, allowPartial: true
  });
  expect(downstream.status).toBe("BLOCKED_NO_APPROVED_VISEME_MAPPING");
  expect(downstream.readyForDH59).toBe(false);
  expect(external).toEqual([]);
});

test("DH-72 blocks a candidate JSON paired with a different source audio file", async ({ page }) => {
  const wav = wavFixture();
  const wrongCandidate = {
    schema: "aivault.dh67.long-audio-candidate-inference.v1",
    sourceAudioSha256: "0".repeat(64),
    durationMs: 1000,
    approvalStatus: "CANDIDATE_ONLY",
    humanReviewRequired: true,
    automaticAlignment: false,
    transcriptGenerated: false,
    uploaded: false,
    persisted: false,
    rightsEvidence: {
      sourceType: "explicit_consent",
      evidenceRef: "synthetic-browser-consent-fixture",
      rightsConfirmed: true,
      consentConfirmed: true,
      usageScope: "singing inference and evaluation"
    },
    merged: { segments: [] }
  };
  await page.goto(origin + "/digital-human/native-phoneme/dh72-human-review-workbench.html");
  await page.locator("#candidateFile").setInputFiles({
    name: "wrong-hash-candidate.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(wrongCandidate))
  });
  await page.locator("#audioFile").setInputFiles({ name: "source.wav", mimeType: "audio/wav", buffer: wav });
  await expect(page.locator("#loadStatus")).toContainText("DH72_SOURCE_AUDIO_HASH_MISMATCH");
  await expect(page.locator("#exportButton")).toBeDisabled();
});
