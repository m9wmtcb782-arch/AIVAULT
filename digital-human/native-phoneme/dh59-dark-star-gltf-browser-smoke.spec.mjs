import { test, expect } from "@playwright/test";

test("loads the real pinned Dark Star GLB and applies all 27 morph bindings", async ({ page }) => {
  test.setTimeout(120000);
  const pageErrors = [];
  page.on("pageerror", error => pageErrors.push(String(error)));
  await page.goto("http://127.0.0.1:4173/digital-human/native-phoneme/dh59-dark-star-gltf-browser-smoke.html");
  await page.waitForFunction(
    () => ["PASS", "FAIL"].includes(document.body.dataset.resultStatus),
    { timeout: 100000 }
  );
  const result = await page.evaluate(() => window.__DH59_BROWSER_SMOKE__);
  expect(result?.status, JSON.stringify(result)).toBe("PASS");
  expect(result.assetGitBlobSha1).toBe("a73ecfec3d383ec27b9f50642e039bf1427f1c18");
  expect(result.faceMorphCount).toBe(65);
  expect(result.teethMorphCount).toBe(31);
  expect(result.bindingCount).toBe(27);
  expect(result.appliedNodeCount).toBe(2);
  expect(result.appliedMorphWeightCount).toBe(96);
  expect(result.audioClockMs).toBe(500);
  expect(pageErrors).toEqual([]);
});
