import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../singing-benchmark-lab.html", import.meta.url), "utf8");

test("workbench loads the DH-62 orchestrator as a local relative module", () => {
  assert.match(html, /from '\.\/native-phoneme\/dh62-integrated-singing-benchmark\.mjs'/);
  assert.match(html, /evaluateDH62IntegratedSingingBenchmark\(/);
});

test("workbench accepts one JSON bundle and renders all independent benchmark metrics", () => {
  for (const key of ["manifest", "split", "references", "predictions", "profiles"]) assert.ok(html.includes("bundle." + key));
  for (const metric of ["音素錯誤率", "邊界 F1", "有聲判斷 F1", "平均音高誤差", "顫音 F1"]) {
    assert.ok(html.includes(metric));
  }
});

test("workbench enforces a local file size cap and exports a JSON report", () => {
  assert.match(html, /MAX_BYTES=25\*1024\*1024/);
  assert.match(html, /URL\.createObjectURL\(blob\)/);
  assert.match(html, /aivault-dh62-integrated-singing-report\.json/);
});

test("workbench has no network or remote persistence API", () => {
  for (const forbidden of ["fetch(", "XMLHttpRequest", "WebSocket", "sendBeacon(", "localStorage", "indexedDB", "navigator.sendBeacon"]) {
    assert.ok(!html.includes(forbidden), "unexpected network or persistence API: " + forbidden);
  }
});

test("workbench warns about source hash attestation and lack of real-world accuracy claims", () => {
  assert.match(html, /不會在本頁重新計算音訊雜湊/);
  assert.match(html, /不代表已建立真實世界準確率/);
});
