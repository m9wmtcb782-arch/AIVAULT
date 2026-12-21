import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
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
      const relative = normalize(pathname).replace(/^([/\\]|\.\.(?:[/\\]|$))+/g, "");
      const path = join(root, relative || "index.html");
      const body = await readFile(path);
      const type = extname(path) === ".html" ? "text/html" : extname(path) === ".mjs" ? "text/javascript" : "application/octet-stream";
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

test("DH-40 local audio workbench decodes, analyzes, annotates and exports without upload", async ({ page }) => {
  const requests = [];
  page.on("request", request => requests.push(request.url()));
  await page.goto(`${origin}/digital-human/native-phoneme/dh40-annotation-workbench.html`);
  await expect(page.getByRole("heading", { name: /DH-40 語音標註工作台/ })).toBeVisible();

  await page.locator("#audioFile").setInputFiles({
    name: "synthetic-220hz.wav",
    mimeType: "audio/wav",
    buffer: makeWav()
  });
  await expect(page.locator("#status")).toContainText("音訊已在本機解碼", { timeout: 15000 });
  await expect(page.locator("#runAnalysis")).toBeEnabled();

  await page.locator("#runAnalysis").click();
  await expect(page.locator("#analysisStatus")).toContainText("分析完成", { timeout: 15000 });
  await expect(page.locator("#analysisResult")).toContainText("Mel 40 維");

  await page.locator("#rangeStart").fill("0.1");
  await page.locator("#rangeEnd").fill("0.4");
  await page.locator("#unitText").fill("你");
  await page.locator("#phone").fill("n");
  await page.locator("#add").click();
  await expect(page.locator("#count")).toHaveText("1 段");

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#export").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("aivault-dh40-annotations.json");

  expect(requests.some(url => /supabase|storage\.googleapis|api\./i.test(url))).toBe(false);
});
