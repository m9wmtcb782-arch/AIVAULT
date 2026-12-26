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

function planServer(planFor) {
  return http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const goal = String(body.messages?.[0]?.content ?? "").split("\n").filter((l) => l.startsWith("目標：")).pop() ?? "";
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: body.model, message: { content: JSON.stringify(planFor(goal, body)) } }));
    });
  });
}

test("console UI and control plane on loopback", async () => {
  const mock = planServer((goal) => /刪除|delete/i.test(goal)
    ? { steps: [{ tool: "delete_note", args: { path: "notes/tmp.md" }, rationale: "delete" }], summary: "delete" }
    : { steps: [{ tool: "write_note", args: { content: goal }, rationale: "note" }], summary: "note" });
  const mockPort = await listen(mock);
  const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "claw-console-"));
  fs.mkdirSync(path.join(dataDir, "workspace", "notes"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "workspace", "notes", "tmp.md"), "tmp");
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, ollamaUrl: "http://127.0.0.1:" + mockPort + "/api/chat" });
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
    assert.deepEqual(names, ["base1-github-patrol", "compute-pool-health-check", "daily-briefing", "email-correspondence", "local-notes-memory", "task-planner-checklist", "web-research"]);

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
    await close(mock);
    fs.rmSync(dataDir, { recursive: true, force: true });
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


test("wave4 e2e: real model plan, persistence, real delete, audit, loopback token", async () => {
  const seen = [];
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      seen.push(body);
      const goal = String(body.messages?.[0]?.content ?? "").split("\n").filter((l) => l.startsWith("目標：")).pop() ?? "";
      let plan;
      if (goal.includes("刪除")) plan = { steps: [{ tool: "delete_note", args: { path: "notes/victim.md" }, rationale: "remove" }], summary: "delete" };
      else if (goal.includes("壞計畫")) plan = "this is not json";
      else plan = { steps: [{ tool: "write_note", args: { content: goal, apiKey: "sk-secretvalue123" }, rationale: "save" }], summary: "saved" };
      const content = goal.includes("圍欄") ? "\n```json\n" + JSON.stringify(plan) + "\n```\n" : (typeof plan === "string" ? plan : JSON.stringify(plan));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: body.model, message: { content } }));
    });
  });
  const mockPort = await listen(mock);
  const dataDir = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "claw-wave4-"));
  const ollamaUrl = "http://127.0.0.1:" + mockPort + "/api/chat";
  let started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, ollamaUrl });
  let base = "http://127.0.0.1:" + started.port;
  const post = (url, body, headers = {}) => fetch(base + url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });
  try {
    const bad = await post("/api/goals", "{not json");
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).code, "INVALID_JSON");
    const empty = await post("/api/goals", JSON.stringify({ goal: "   " }));
    assert.equal(empty.status, 400);
    assert.equal((await empty.json()).code, "EMPTY_GOAL");
    const missing = await post("/api/goals", JSON.stringify({}));
    assert.equal(missing.status, 400);

    const down = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "claw-down-")), ollamaUrl: "http://127.0.0.1:9/api/chat", timeoutMs: 500 });
    try {
      const unavailable = await (await fetch("http://127.0.0.1:" + down.port + "/api/goals", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ goal: "整理筆記" }) })).json();
      assert.ok(["PAUSED_QUOTA", "MODEL_UNAVAILABLE"].includes(unavailable.status), unavailable.status);
      assert.equal(unavailable.paid_fallback, false);
      assert.notEqual(unavailable.status, "COMPLETED");
    } finally {
      await close(down.server);
    }

    const callsBefore = seen.length;
    const written = await (await post("/api/goals", JSON.stringify({ goal: "整理本地筆記" }))).json();
    assert.equal(written.status, "COMPLETED", JSON.stringify(written));
    assert.ok(seen.length > callsBefore);
    assert.equal(seen.at(-1).options.num_thread, 2);
    const notesDir = path.join(dataDir, "workspace", "notes");
    const notes1 = fs.readdirSync(notesDir).filter((n) => n.endsWith(".md"));
    assert.equal(notes1.length, 1);
    assert.notEqual(notes1[0], "goal.md");
    const fenced = await (await post("/api/goals", JSON.stringify({ goal: "圍欄計畫" }))).json();
    assert.equal(fenced.status, "COMPLETED", JSON.stringify(fenced));
    const notes2 = fs.readdirSync(notesDir).filter((n) => n.endsWith(".md"));
    assert.equal(notes2.length, 2);
    const invalid = await (await post("/api/goals", JSON.stringify({ goal: "壞計畫" }))).json();
    assert.equal(invalid.status, "PLAN_INVALID");

    fs.writeFileSync(path.join(notesDir, "victim.md"), "delete me");
    const waiting = await (await post("/api/goals", JSON.stringify({ goal: "請刪除 victim" }))).json();
    assert.equal(waiting.status, "WAITING_APPROVAL", JSON.stringify(waiting));
    assert.ok(waiting.approvalId);
    assert.equal(fs.existsSync(path.join(notesDir, "victim.md")), true);
    const approvalsBefore = JSON.parse(fs.readFileSync(path.join(dataDir, "approvals.json"), "utf8"));
    assert.equal(approvalsBefore.approvals.some((a) => a.id === waiting.approvalId && a.status === "WAITING_APPROVAL"), true);

    const memoryPath = path.join(dataDir, "agents", "darkstar", "MEMORY.md");
    const memoryBefore = fs.readFileSync(memoryPath, "utf8");
    const auditBefore = fs.readFileSync(path.join(dataDir, "audit.jsonl"), "utf8");
    await close(started.server);

    started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, ollamaUrl });
    base = "http://127.0.0.1:" + started.port;
    assert.equal(fs.readFileSync(memoryPath, "utf8"), memoryBefore);
    assert.equal(fs.readFileSync(path.join(dataDir, "audit.jsonl"), "utf8"), auditBefore);
    const approvalsAfter = JSON.parse(fs.readFileSync(path.join(dataDir, "approvals.json"), "utf8"));
    assert.equal(approvalsAfter.approvals.some((a) => a.id === waiting.approvalId && a.status === "WAITING_APPROVAL"), true);
    assert.equal(fs.readdirSync(notesDir).filter((n) => n.endsWith(".md")).length, 3);

    const approved = await (await post("/api/approvals/" + waiting.approvalId, JSON.stringify({ decision: "approve" }))).json();
    assert.equal(approved.status, "APPROVED", JSON.stringify(approved));
    assert.equal(approved.executed, true);
    assert.equal(JSON.stringify(approved).includes("simulated"), false);
    assert.equal(fs.existsSync(path.join(notesDir, "victim.md")), false);
    assert.match(fs.readFileSync(memoryPath, "utf8"), /APPROVED/);

    fs.writeFileSync(path.join(notesDir, "victim.md"), "keep me");
    const waiting2 = await (await post("/api/goals", JSON.stringify({ goal: "請刪除 victim" }))).json();
    const rejected = await (await post("/api/approvals/" + waiting2.approvalId, JSON.stringify({ decision: "reject" }))).json();
    assert.equal(rejected.status, "REJECTED");
    assert.equal(fs.existsSync(path.join(notesDir, "victim.md")), true);
    assert.match(fs.readFileSync(memoryPath, "utf8"), /REJECTED/);

    const audit = await (await fetch(base + "/api/audit")).json();
    assert.ok(audit.entries.length > 0);
    const dump = JSON.stringify(audit);
    assert.equal(dump.includes("sk-secretvalue123"), false);
    assert.ok(dump.includes("delete_note"));
    assert.ok(audit.entries.some((e) => e.decision === "REJECT"));
  } finally {
    await close(started.server);
    await close(mock);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("wave4 loopback token is required when configured", async () => {
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, token: "loopback-secret-token" });
  try {
    const denied = await fetch("http://127.0.0.1:" + started.port + "/api/status");
    assert.equal(denied.status, 401);
    const wrong = await fetch("http://127.0.0.1:" + started.port + "/api/status", { headers: { authorization: "Bearer wrong-token-xx" } });
    assert.equal(wrong.status, 401);
    const ok = await fetch("http://127.0.0.1:" + started.port + "/api/status", { headers: { authorization: "Bearer loopback-secret-token" } });
    assert.equal(ok.status, 200);
    const page = await fetch("http://127.0.0.1:" + started.port + "/");
    assert.equal(page.status, 401);
    const audit = await fetch("http://127.0.0.1:" + started.port + "/api/audit");
    assert.equal(audit.status, 401);
  } finally {
    await close(started.server);
  }
});


test("strict allowlist CORS", async () => {
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, allowOrigins: ["http://100.64.0.1:4173"] });
  assert.equal(started.ok, true);
  const base = "http://127.0.0.1:" + started.port;
  const preflight = (origin) => fetch(base + "/api/goals", { method: "OPTIONS", headers: { Origin: origin, "Access-Control-Request-Method": "POST" } });
  try {
    for (const origin of ["https://m9wmtcb782-arch.github.io", "http://127.0.0.1:4173", "http://localhost:4173", "http://100.64.0.1:4173"]) {
      const opt = await preflight(origin);
      assert.equal(opt.status, 204, origin);
      assert.equal(opt.headers.get("access-control-allow-origin"), origin);
      assert.equal(opt.headers.get("vary"), "Origin");
      assert.equal(opt.headers.get("access-control-allow-methods"), "GET, POST, DELETE, OPTIONS");
      assert.equal(opt.headers.get("access-control-allow-headers"), "Content-Type, Authorization");
      const get = await fetch(base + "/health", { headers: { Origin: origin } });
      assert.equal(get.status, 200, origin);
      assert.equal(get.headers.get("access-control-allow-origin"), origin);
      assert.equal(get.headers.get("vary"), "Origin");
      const state = await fetch(base + "/api/state", { headers: { Origin: origin } });
      assert.equal(state.status, 200);
      assert.equal(state.headers.get("access-control-allow-origin"), origin);
    }

    const evilOpt = await preflight("https://evil.example.com");
    assert.equal(evilOpt.status, 403);
    assert.equal(evilOpt.headers.get("access-control-allow-origin"), null);
    const evilGet = await fetch(base + "/health", { headers: { Origin: "https://evil.example.com" } });
    assert.equal(evilGet.headers.get("access-control-allow-origin"), null);
    const evilPost = await fetch(base + "/api/heartbeat", { method: "POST", headers: { Origin: "https://evil.example.com", "content-type": "application/json" }, body: "{}" });
    assert.equal(evilPost.headers.get("access-control-allow-origin"), null);
    const star = await preflight("*");
    assert.equal(star.status, 403);
    assert.equal(star.headers.get("access-control-allow-origin"), null);
  } finally {
    await close(started.server);
  }

  const rejected = await startConsoleServer({ host: "127.0.0.1", port: 0, allowOrigins: ["*"] });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, "ALLOW_ORIGIN_INVALID");
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
