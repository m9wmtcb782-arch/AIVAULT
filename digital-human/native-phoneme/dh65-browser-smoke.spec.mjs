import { test, expect } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { once } from "node:events";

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
