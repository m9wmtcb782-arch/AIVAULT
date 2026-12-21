import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

const root = process.cwd();
let server;
let origin;

function makeWav(seconds = 1, sampleRate = 16000, frequency = 220) {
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
    out.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / sampleRate) * 9000), 44 + i * 2);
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

test("DH-79 loads local A/B audio, creates two independent annotations and exports a DH-77 candidate", async ({ page }) => {
  const external = [];
  page.on("request", request => {
    if (!request.url().startsWith(origin) && !request.url().startsWith("blob:")) external.push(request.url());
  });

  await page.goto(`${origin}/digital-human/native-phoneme/dh79-audio-pair-annotation-workbench.html`);
  await expect(page.getByRole("heading", { name: /DH-79.*音訊配對人工標註工作台/ })).toBeVisible();

  await page.locator("#audioA").setInputFiles({
    name: "same-performance-a.wav", mimeType: "audio/wav", buffer: makeWav(1, 16000, 220)
  });
  await expect(page.locator("#metaA")).toContainText("SHA-256", { timeout: 15000 });
  await page.locator("#audioB").setInputFiles({
    name: "same-performance-b.wav", mimeType: "audio/wav", buffer: makeWav(1, 16000, 221)
  });
  await expect(page.locator("#metaB")).toContainText("SHA-256", { timeout: 15000 });

  await page.locator("#distance").fill("0.12");
  await page.locator("#featureContract").fill("logmel-v1-80bins");
  await page.locator("#reviewerA").fill("reviewer-alpha");
  await page.locator("#reviewerB").fill("reviewer-beta");
  await page.locator("#sourceGroups").fill("performance-01");
  await page.locator("#validatePair").click();
  await expect(page.locator("#pairStatus")).toContainText("配對資料基本欄位完整");

  await page.locator("#rationaleA").fill("比較音高走向、咬字與呼吸位置後判斷為同一演唱。");
  await page.locator('[data-reviewer="A"][data-label="SAME_PERFORMANCE"]').click();
  await expect(page.locator("#adjudicationStatus")).toContainText("等待另一位獨立覆核者");
  await page.locator("#rationaleB").fill("獨立比較後，確認為同一段演唱。");
  await page.locator('[data-reviewer="B"][data-label="SAME_PERFORMANCE"]').click();
  await expect(page.locator("#adjudicationStatus")).toContainText("ADJUDICATED");
  await expect(page.locator("#exportDh78")).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#exportDh78").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("dh79-pair-local-001.json");
  expect(external).toEqual([]);
});

test("DH-80 requires a third independent adjudicator before disputed labels can be exported", async ({ page }) => {
  await page.goto(`${origin}/digital-human/native-phoneme/dh79-audio-pair-annotation-workbench.html`);
  await page.locator("#audioA").setInputFiles({
    name: "disputed-a.wav", mimeType: "audio/wav", buffer: makeWav(1, 16000, 220)
  });
  await expect(page.locator("#metaA")).toContainText("SHA-256", { timeout: 15000 });
  await page.locator("#audioB").setInputFiles({
    name: "disputed-b.wav", mimeType: "audio/wav", buffer: makeWav(1, 16000, 221)
  });
  await expect(page.locator("#metaB")).toContainText("SHA-256", { timeout: 15000 });

  await page.locator("#distance").fill("0.12");
  await page.locator("#featureContract").fill("logmel-v1-80bins");
  await page.locator("#reviewerA").fill("reviewer-alpha");
  await page.locator("#reviewerB").fill("reviewer-beta");
  await page.locator("#sourceGroups").fill("performance-01");
  await page.locator("#validatePair").click();

  await page.locator("#rationaleA").fill("Reviewer A evidence.");
  await page.locator('[data-reviewer="A"][data-label="SAME_PERFORMANCE"]').click();
  await page.locator("#rationaleB").fill("Reviewer B evidence.");
  await page.locator('[data-reviewer="B"][data-label="DIFFERENT_PERFORMANCE"]').click();
  await expect(page.locator("#adjudicationStatus")).toContainText("第三位獨立裁決者");
  await expect(page.locator("#exportDh78")).toBeDisabled();

  await page.locator("#adjudicatorId").fill("senior-adjudicator");
  await page.locator("#finalLabel").selectOption("SAME_PERFORMANCE");
  await page.locator("#adjudicatorRationale").fill("Reviewed the original source evidence and resolved the conflict.");
  await page.locator("#resolveDispute").click();
  await expect(page.locator("#adjudicationStatus")).toContainText("DH-80 人工裁決完成");
  await expect(page.locator("#exportDh78")).toBeEnabled();

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#exportDh78").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("dh79-pair-local-001.json");
});
