import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";
import { evaluateHostHealth, createResourceGuard, readHostSnapshot } from "../resource-guard.mjs";
import { createOllamaAdapter } from "../providers/ollama-adapter.mjs";
import { startConsoleServer } from "../console-ui.mjs";

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const host = new URL(String(input), "http://127.0.0.1").hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    external.push(String(input));
    throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST");
  }
  return realFetch(input, init);
};
test.after(() => {
  globalThis.fetch = realFetch;
  assert.equal(external.length, 0);
});

function healthy() {
  return { totalMem: 8 * 1024 ** 3, freeMem: 4 * 1024 ** 3, load1m: 0.4, cpuCount: 4, swapUsedMb: 10 };
}

test("healthy snapshot is allowed", () => {
  const health = evaluateHostHealth(healthy());
  assert.equal(health.action, "ALLOW");
  assert.equal(health.safe_to_run, true);
  assert.ok(health.recommended_threads <= 2);
  assert.deepEqual(health.reasons, []);
  const snap = readHostSnapshot();
  assert.equal(snap.swapUsedMb, null);
  assert.equal(Object.hasOwn(snap, "hostname"), false);
});

test("low free memory pauses", () => {
  const health = evaluateHostHealth({ ...healthy(), freeMem: 1 * 1024 ** 3 });
  assert.equal(health.action, "PAUSE");
  assert.equal(health.safe_to_run, false);
  assert.ok(health.reasons.includes("LOW_MEMORY"));
  assert.equal(health.recommended_threads, 0);
});

test("high swap pauses", () => {
  const health = evaluateHostHealth({ ...healthy(), swapUsedMb: 501 });
  assert.equal(health.action, "PAUSE");
  assert.equal(health.safe_to_run, false);
  assert.ok(health.reasons.includes("HIGH_SWAP"));
});

test("high cpu load throttles and critical load pauses", () => {
  const throttle = evaluateHostHealth({ ...healthy(), load1m: 4 * 0.85 });
  assert.equal(throttle.action, "THROTTLE");
  assert.ok(throttle.reasons.includes("HIGH_CPU_LOAD"));
  assert.ok(throttle.recommended_threads <= 1);
  const pause = evaluateHostHealth({ ...healthy(), load1m: 4 * 1.25 });
  assert.equal(pause.action, "PAUSE");
  assert.equal(pause.safe_to_run, false);
  assert.ok(pause.reasons.includes("HIGH_CPU_LOAD"));
  assert.ok(pause.recommended_threads <= 1);
});

test("ollama adapter pause makes zero fetch calls", async () => {
  let calls = 0;
  const guard = createResourceGuard({
    getSnapshot: () => ({ ...healthy(), freeMem: 0.1 * 1024 ** 3 }),
  });
  const adapter = createOllamaAdapter({
    resourceGuard: guard,
    fetchImpl: async () => {
      calls += 1;
      throw new Error("fetch should not run");
    },
  });
  const result = await adapter.infer({ prompt: "hello" });
  assert.equal(result.ok, false);
  assert.equal(result.code, "HOST_GUARD_PAUSED");
  assert.equal(result.status, "HOST_GUARD_PAUSED");
  assert.equal(result.paid_fallback, false);
  assert.equal(calls, 0);
});

test("status and briefing include host health without host identity or paths", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw-resource-"));
  const token = "resource-token";
  const guard = createResourceGuard({ getSnapshot: healthy });
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, resourceGuard: guard });
  const base = "http://127.0.0.1:" + started.port;
  const auth = { authorization: "Bearer " + token };
  const hostname = os.hostname();
  const username = os.userInfo().username;
  try {
    const status = await fetch(base + "/api/status", { headers: auth });
    assert.equal(status.status, 200);
    const statusBody = await status.json();
    assert.equal(statusBody.host_health.action, "ALLOW");
    assert.equal(typeof statusBody.host_health.safe_to_run, "boolean");

    const json = await fetch(base + "/api/briefing?format=json", { headers: auth });
    assert.equal(json.status, 200);
    const jsonBody = await json.json();
    assert.equal(jsonBody.briefing.host_health.action, "ALLOW");

    const md = await fetch(base + "/api/briefing?format=md", { headers: auth });
    assert.equal(md.status, 200);
    const mdText = await md.text();
    assert.equal(mdText.includes("## 主機資源保護"), true);

    for (const blob of [JSON.stringify(statusBody), JSON.stringify(jsonBody), mdText]) {
      if (hostname) assert.equal(blob.includes(hostname), false, "hostname");
      if (username) assert.equal(blob.includes(username), false, "username");
      assert.equal(blob.includes(dataDir), false, "dataDir");
      assert.equal(blob.includes(token), false, "token");
    }
  } finally {
    await new Promise((resolve) => started.server.close(() => resolve()));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
