import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { recordExperience, getExperienceStats } from "../modules/darkstar-claw-gateway/memory/experience-store.mjs";
import { searchMemory } from "../modules/darkstar-claw-gateway/memory/memory-index.mjs";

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

function listen(server) { return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

test("experiences, lessons, redaction, drafts and stats endpoints", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw11-"));
  fs.mkdirSync(path.join(dataDir, "workspace", "notes"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "workspace", "notes", "victim.md"), "delete me");
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const prompt = String(payload.messages?.[0]?.content ?? "");
      const goal = prompt.split("\n").filter((l) => l.startsWith("目標：")).pop() ?? prompt;
      let plan;
      if (goal.includes("草稿")) plan = { steps: [{ tool: "draft_email", args: { to: "founder@example.com", subject: "草稿主旨", body: "草稿內文" } }] };
      else if (goal.includes("刪除")) plan = { steps: [{ tool: "delete_note", args: { path: "notes/victim.md" } }] };
      else plan = { steps: [{ tool: "read_note", tier: "safe_read", args: { query: "ok" } }] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { content: JSON.stringify(plan) } }));
    });
  });
  const mockPort = await listen(mock);
  const token = "wave10-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, ollamaUrl: "http://127.0.0.1:" + mockPort + "/api/chat" });
  const base = "http://127.0.0.1:" + started.port;
  const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
  try {
    const emptyStats = getExperienceStats(path.join(dataDir, "missing"));
    assert.equal(emptyStats.total, 0);

    const goal = await (await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "整理本地筆記 sk-secret-abc123456" }) })).json();
    assert.equal(goal.status, "COMPLETED", JSON.stringify(goal));

    const waiting = await (await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "請刪除 victim" }) })).json();
    assert.equal(waiting.status, "WAITING_APPROVAL", JSON.stringify(waiting));
    const rejected = await (await fetch(base + "/api/approvals/" + waiting.approvalId, { method: "POST", headers: auth, body: JSON.stringify({ decision: "reject" }) })).json();
    assert.equal(rejected.status, "REJECTED");

    fs.writeFileSync(path.join(dataDir, "workspace", "notes", "victim.md"), "delete me");
    const waiting2 = await (await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "請刪除 victim" }) })).json();
    const approved = await (await fetch(base + "/api/approvals/" + waiting2.approvalId, { method: "POST", headers: auth, body: JSON.stringify({ decision: "approve" }) })).json();
    assert.equal(approved.status, "APPROVED", JSON.stringify(approved));

    recordExperience(dataDir, { goal: "feedback gsk_fakekey987654", outcome: "FAILED", feedback: "Bearer tok_999888 password=hunter2", model_provider: "ollama" });

    const exp = fs.readFileSync(path.join(dataDir, "datasets", "experiences.jsonl"), "utf8");
    const lessons = fs.readFileSync(path.join(dataDir, "agents", "darkstar", "LESSONS.md"), "utf8");
    for (const secret of ["sk-secret-abc123456", "gsk_fakekey987654", "tok_999888", "hunter2"]) {
      assert.equal(exp.includes(secret), false, secret);
      assert.equal(lessons.includes(secret), false, secret);
    }
    assert.match(exp, /COMPLETED/);
    assert.match(exp, /REJECTED/);
    assert.match(exp, /APPROVED/);
    assert.match(lessons, /COMPLETED/);

    fs.appendFileSync(path.join(dataDir, "agents", "darkstar", "LESSONS.md"), "- 教訓：算力池 lesson-keyword tailscale\n");
    assert.equal(searchMemory(dataDir, "算力池")[0].id, "LESSONS.md");
    assert.equal(searchMemory(dataDir, "tailscale")[0].id, "LESSONS.md");

    const draft = await (await fetch(base + "/api/goals", { method: "POST", headers: auth, body: JSON.stringify({ goal: "寫一封草稿" }) })).json();
    assert.equal(draft.status, "COMPLETED", JSON.stringify(draft));
    assert.equal((await fetch(base + "/api/drafts")).status, 401);
    const drafts = await (await fetch(base + "/api/drafts", { headers: auth })).json();
    assert.equal(drafts.ok, true);
    assert.equal(drafts.count, 1);
    assert.equal(drafts.drafts[0].to, "founder@example.com");
    assert.equal(drafts.drafts[0].subject, "草稿主旨");
    assert.equal(drafts.drafts[0].body, "草稿內文");

    assert.equal((await fetch(base + "/api/experiences/stats")).status, 401);
    const stats = await (await fetch(base + "/api/experiences/stats", { headers: auth })).json();
    assert.equal(stats.ok, true);
    assert.ok(stats.total >= 4);
    assert.ok(stats.byOutcome.COMPLETED >= 1);
    assert.ok(stats.byOutcome.REJECTED >= 1);
    assert.ok(stats.byOutcome.APPROVED >= 1);
  } finally {
    await close(started.server);
    await close(mock);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  
});

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createFreeCloudProviders, resolveFreeCloudModels, DEFAULT_GROQ_MODEL, DEFAULT_GEMINI_MODEL } from "../modules/darkstar-claw-gateway/adapters/free-cloud-adapter.mjs";
import { routeModel } from "../modules/darkstar-claw-gateway/model-router.mjs";
import { AutonomyLoop } from "../modules/darkstar-claw-gateway/autonomy-loop.mjs";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";
import { MemoryStore } from "../modules/darkstar-claw-gateway/memory-store.mjs";
import { createConsoleRuntime } from "../modules/darkstar-claw-gateway/console-ui.mjs";

function cloudMock(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      seen.push({ url: req.url, body });
      handler(req, res, body, seen);
    });
  });
  return { server, seen };
}

test("free cloud default models and overrides", async () => {
  assert.equal(DEFAULT_GROQ_MODEL, "openai/gpt-oss-20b");
  assert.equal(DEFAULT_GEMINI_MODEL, "gemini-2.5-flash");
  assert.deepEqual(resolveFreeCloudModels({ env: {} }), { groqModel: "openai/gpt-oss-20b", geminiModel: "gemini-2.5-flash" });
  assert.deepEqual(resolveFreeCloudModels({ env: { DARKSTAR_GROQ_MODEL: "env-groq", DARKSTAR_GEMINI_MODEL: "env-gemini" } }), { groqModel: "env-groq", geminiModel: "env-gemini" });
  assert.deepEqual(resolveFreeCloudModels({ groqModel: "cli-groq", geminiModel: "cli-gemini", env: { DARKSTAR_GROQ_MODEL: "env-groq", DARKSTAR_GEMINI_MODEL: "env-gemini" } }), { groqModel: "cli-groq", geminiModel: "cli-gemini" });

  const bodies = [];
  const mock = cloudMock((req, res, body) => {
    bodies.push(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ choices: [{ message: { content: "ok" } }] }));
  });
  const port = await listen(mock.server);
  try {
    const cloud = createFreeCloudProviders({ enableFreeCloud: true, env: { GROQ_API_KEY: "groq-test-key" }, groqBaseUrl: "http://127.0.0.1:" + port + "/groq" });
    const out = await cloud.groq.infer({ prompt: "hi" });
    assert.equal(out.ok, true);
    assert.equal(JSON.parse(bodies[0]).model, "openai/gpt-oss-20b");
  } finally {
    await close(mock.server);
  }

  const runtime = createConsoleRuntime({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "claw-model-")), enableFreeCloud: true, env: { DARKSTAR_GROQ_MODEL: "env-groq", DARKSTAR_GEMINI_MODEL: "env-gemini" }, groqModel: "cli-groq" });
  assert.equal(runtime.cloudModels.groqModel, "cli-groq");
  assert.equal(runtime.cloudModels.geminiModel, "env-gemini");

  const cli = fileURLToPath(new URL("../modules/darkstar-claw-gateway/cli.mjs", import.meta.url));
  const child = spawn(process.execPath, [cli, "--serve", "--port", "0", "--enable-free-cloud", "--groq-model", "cli-groq-flag", "--gemini-model", "cli-gemini-flag", "--data-dir", fs.mkdtempSync(path.join(os.tmpdir(), "claw-cli-"))], {
    env: { ...process.env, DARKSTAR_GROQ_MODEL: "env-groq", DARKSTAR_GEMINI_MODEL: "env-gemini" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const line = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("cli timeout")), 8000);
    child.stdout.on("data", (c) => {
      buf += c.toString("utf8");
      if (buf.includes("\n")) { clearTimeout(timer); resolve(buf); }
    });
    child.on("error", reject);
  });
  child.kill("SIGTERM");
  const started = JSON.parse(line.trim().split("\n")[0]);
  assert.equal(started.ok, true);
  assert.equal(started.groqModel, "cli-groq-flag");
  assert.equal(started.geminiModel, "cli-gemini-flag");
});

test("404 is MODEL_NOT_FOUND, 429 stays quota, groq 404 falls back to gemini", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claw-404-"));
  const mock = cloudMock((req, res) => {
    if (req.url.startsWith("/groq-404")) { res.writeHead(404); res.end("{}"); return; }
    if (req.url.startsWith("/gemini-404")) { res.writeHead(404); res.end("{}"); return; }
    if (req.url.startsWith("/groq-429") || req.url.startsWith("/gemini-429")) { res.writeHead(429); res.end("{}"); return; }
    if (req.url.startsWith("/gemini-ok")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ steps: [{ tool: "read_note", tier: "safe_read", args: { query: "ok" } }] }) }] } }] }));
      return;
    }
    res.writeHead(500); res.end("{}");
  });
  const port = await listen(mock.server);
  const base = "http://127.0.0.1:" + port;
  const env = { GROQ_API_KEY: "groq-test-key", GEMINI_API_KEY: "gemini-test-key" };
  const providersFor = (groqPath, geminiPath) => {
    const cloud = createFreeCloudProviders({ enableFreeCloud: true, env, groqBaseUrl: base + groqPath, geminiBaseUrl: base + geminiPath });
    return { ollama: { enabled: false }, computeMesh: { enabled: false }, groq: cloud.groq, gemini: cloud.gemini };
  };
  try {
    const missing = await routeModel({ goal: "x" }, providersFor("/groq-404", "/gemini-404"));
    assert.equal(missing.code, "MODEL_NOT_FOUND");
    assert.equal(missing.status, "MODEL_NOT_FOUND");
    assert.equal(missing.paid_fallback, false);
    assert.equal(missing.models.some((m) => m.provider === "groq" && m.model === "openai/gpt-oss-20b"), true);
    assert.equal(JSON.stringify(missing).includes("groq-test-key"), false);
    assert.equal(JSON.stringify(missing).includes("gemini-test-key"), false);
    assert.notEqual(missing.status, "PAUSED_QUOTA");
    assert.notEqual(missing.code, "QUOTA_EXHAUSTED");

    const quota = await routeModel({ goal: "x" }, providersFor("/groq-429", "/gemini-429"));
    assert.equal(quota.status, "PAUSED_QUOTA");
    assert.equal(quota.code, "QUOTA_EXHAUSTED");
    assert.equal(quota.paid_fallback, false);

    const fallback = await routeModel({ goal: "x" }, providersFor("/groq-404", "/gemini-ok"));
    assert.equal(fallback.ok, true);
    assert.equal(fallback.provider, "gemini");

    const loop = new AutonomyLoop({
      dataDir: root,
      toolRunner: new ToolRunner({ workspaceRoot: path.join(root, "workspace") }),
      memory: new MemoryStore(path.join(root, "memory")),
      providers: providersFor("/groq-404", "/gemini-404"),
    });
    const ran = await loop.run("整理筆記");
    assert.equal(ran.status, "MODEL_NOT_FOUND");
    assert.equal(ran.code, "MODEL_NOT_FOUND");
    assert.equal(ran.paid_fallback, false);

    const loopQuota = new AutonomyLoop({
      toolRunner: new ToolRunner({ workspaceRoot: path.join(root, "workspace") }),
      memory: new MemoryStore(path.join(root, "memory")),
      providers: providersFor("/groq-429", "/gemini-429"),
    });
    const paused = await loopQuota.run("整理筆記");
    assert.equal(paused.status, "PAUSED_QUOTA");
    assert.equal(paused.code, "QUOTA_EXHAUSTED");
    assert.equal(paused.paid_fallback, false);

    const loopFallback = new AutonomyLoop({
      toolRunner: new ToolRunner({ workspaceRoot: path.join(root, "workspace") }),
      memory: new MemoryStore(path.join(root, "memory")),
      providers: providersFor("/groq-404", "/gemini-ok"),
    });
    const ok = await loopFallback.run("整理筆記");
    assert.equal(ok.status, "COMPLETED", JSON.stringify(ok));
    assert.equal(ok.provider, "gemini");
  } finally {
    await close(mock.server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("offline after model tests: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
