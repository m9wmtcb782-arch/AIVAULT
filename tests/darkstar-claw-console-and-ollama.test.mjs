import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkillFile } from "../modules/darkstar-claw-gateway/skill-loader.mjs";
import { createOllamaAdapter } from "../modules/darkstar-claw-gateway/providers/ollama-adapter.mjs";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { routeModel } from "../modules/darkstar-claw-gateway/model-router.mjs";

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  const host = new URL(url, "http://127.0.0.1").hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    external.push(url);
    throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST");
  }
  return realFetch(input, init);
};

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsDir = path.resolve(here, "../modules/darkstar-claw-gateway/skills");

function listen(server) {
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
}
function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test("three built-in SKILL.md packs parse cleanly", () => {
  for (const id of ["local-notes-memory", "task-planner-checklist", "compute-pool-health-check"]) {
    const parsed = loadSkillFile(path.join(skillsDir, id, "SKILL.md"));
    assert.equal(parsed.ok, true, id);
    assert.equal(parsed.skill.name, id);
    assert.ok(parsed.skill.description.length > 0);
    assert.ok(parsed.skill.metadata);
    assert.deepEqual(parsed.skill.flags, []);
    assert.equal(parsed.skill.executable, false);
  }
  const health = loadSkillFile(path.join(skillsDir, "compute-pool-health-check", "SKILL.md"));
  assert.equal(health.skill.metadata.livenessContract, "ONLINE_VERIFIED");
});

test("ollama adapter loopback POST, non-loopback block, http error, timeout", async () => {
  const seen = [];
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      seen.push({ url: req.url, method: req.method, body });
      if (req.url === "/slow") return;
      if (body.model === "fail") {
        res.writeHead(500, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "boom" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: body.model, message: { content: JSON.stringify({ steps: [{ tool: "read_note", tier: "safe_read", args: {} }] }) } }));
    });
  });
  const port = await listen(mock);
  try {
    const adapter = createOllamaAdapter({ url: "http://127.0.0.1:" + port + "/api/chat", timeoutMs: 2000 });
    const ok = await adapter.infer({ goal: "整理筆記" });
    assert.equal(ok.ok, true);
    assert.equal(seen[0].method, "POST");
    assert.equal(seen[0].url, "/api/chat");
    assert.equal(seen[0].body.options.num_thread, 2);
    assert.equal(seen[0].body.stream, false);
    assert.equal(ok.output.steps[0].tool, "read_note");

    const routed = await routeModel({ goal: "x" }, { ollama: adapter, computeMesh: { enabled: false } });
    assert.equal(routed.ok, true);
    assert.equal(routed.provider, "ollama");

    const before = seen.length;
    const blocked = createOllamaAdapter({ url: "https://evil.example/api/chat" });
    const denied = await blocked.infer({ goal: "secret" });
    assert.equal(denied.code, "NON_LOOPBACK_OLLAMA_BLOCKED");
    assert.equal(denied.paid_fallback, false);
    assert.equal(seen.length, before);

    const failing = createOllamaAdapter({ url: "http://127.0.0.1:" + port + "/api/chat", model: "fail" });
    const httpErr = await failing.infer({ goal: "x" });
    assert.equal(httpErr.code, "OLLAMA_HTTP_ERROR");
    assert.equal(httpErr.paid_fallback, false);

    const slow = http.createServer(() => {});
    const slowPort = await listen(slow);
    try {
      const timed = createOllamaAdapter({ url: "http://127.0.0.1:" + slowPort + "/api/chat", timeoutMs: 80 });
      const timeout = await timed.infer({ goal: "x" });
      assert.equal(timeout.code, "OLLAMA_TIMEOUT");
      assert.equal(timeout.paid_fallback, false);
    } finally {
      slow.closeAllConnections?.();
      await close(slow);
    }
  } finally {
    await close(mock);
  }
});

test("console UI and control plane on loopback", async () => {
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0 });
  assert.equal(started.ok, true);
  const base = "http://127.0.0.1:" + started.port;
  try {
    const page = await fetch(base + "/");
    assert.equal(page.status, 200);
    assert.match(page.headers.get("content-type") || "", /text\/html/);
    const csp = page.headers.get("content-security-policy") || "";
    assert.ok(csp.includes("default-src 'none'"));
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.equal(page.headers.get("x-frame-options"), "DENY");
    assert.equal(page.headers.get("referrer-policy"), "no-referrer");
    const html = await page.text();
    assert.equal(/<script[^>]+src=["']https?:/i.test(html), false);
    assert.equal(/cdn|googleapis|unpkg|jsdelivr/i.test(html), false);
    assert.match(html, /viewport/);

    const skills = await (await fetch(base + "/api/skills")).json();
    const names = skills.skills.map((s) => s.name).sort();
    assert.deepEqual(names, ["compute-pool-health-check", "local-notes-memory", "task-planner-checklist"]);

    const goal = await (await fetch(base + "/api/goals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "整理本地筆記" }) })).json();
    assert.equal(goal.status, "COMPLETED");
    const memory = await (await fetch(base + "/api/memory")).json();
    assert.match(memory.memory, /COMPLETED/);

    const waiting = await (await fetch(base + "/api/goals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "高風險：刪除暫存筆記" }) })).json();
    assert.equal(waiting.status, "WAITING_APPROVAL");
    assert.ok(waiting.approvalId);
    const approved = await (await fetch(base + "/api/approvals/" + waiting.approvalId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "approve" }) })).json();
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.executed, true);

    const waiting2 = await (await fetch(base + "/api/goals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "高風險：刪除暫存筆記" }) })).json();
    const rejected = await (await fetch(base + "/api/approvals/" + waiting2.approvalId, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "reject" }) })).json();
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.executed, false);

    const hb = await (await fetch(base + "/api/heartbeat", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json();
    assert.equal(hb.ok, true);
    assert.ok(["COMPLETED", "IDLE_SILENT", "PAUSED_QUOTA", "WAITING_APPROVAL"].includes(hb.status));
  } finally {
    await close(started.server);
  }
});

test("non-loopback console requires token", async () => {
  const refused = await startConsoleServer({ host: "0.0.0.0", port: 0, token: "" });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "NON_LOOPBACK_TOKEN_REQUIRED");

  const started = await startConsoleServer({ host: "0.0.0.0", port: 0, token: "local-console-token" });
  assert.equal(started.ok, true);
  try {
    const denied = await fetch("http://127.0.0.1:" + started.port + "/api/status");
    assert.equal(denied.status, 401);
    const allowed = await fetch("http://127.0.0.1:" + started.port + "/api/status", { headers: { authorization: "Bearer local-console-token" } });
    assert.equal(allowed.status, 200);
  } finally {
    await close(started.server);
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
