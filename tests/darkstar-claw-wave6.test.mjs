import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { routeModel } from "../modules/darkstar-claw-gateway/model-router.mjs";
import { createFreeCloudProviders } from "../modules/darkstar-claw-gateway/adapters/free-cloud-adapter.mjs";
import { ChannelHub } from "../modules/darkstar-claw-gateway/channels/channel-hub.mjs";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";
import { AutonomyLoop } from "../modules/darkstar-claw-gateway/autonomy-loop.mjs";
import { MemoryStore } from "../modules/darkstar-claw-gateway/memory-store.mjs";
import { McpBridge } from "../modules/darkstar-claw-gateway/tools/mcp-bridge.mjs";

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

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "claw7-")); }
function listen(server) { return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

test("free cloud disabled by default and priority with mocks", async () => {
  const off = createFreeCloudProviders({ enableFreeCloud: false, env: { GROQ_API_KEY: "groq-test-key", GEMINI_API_KEY: "gemini-test-key" } });
  const disabled = await routeModel({ goal: "x" }, { ollama: { enabled: false }, computeMesh: { enabled: false }, groq: off.groq, gemini: off.gemini });
  assert.equal(disabled.ok, false);
  assert.equal(disabled.status, "PAUSED_QUOTA");
  assert.equal(disabled.paid_fallback, false);

  const hits = [];
  const server = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === "/groq" && hits.filter((u) => u === "/groq").length === 1) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ steps: [] }) } }] }));
      return;
    }
    if (req.url === "/groq") { res.writeHead(429); res.end("{}"); return; }
    if (req.url === "/gemini" && hits.filter((u) => u === "/gemini").length === 1) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ steps: [] }) }] } }] }));
      return;
    }
    res.writeHead(429); res.end("{}");
  });
  const port = await listen(server);
  const base = "http://127.0.0.1:" + port;
  try {
    const cloud = createFreeCloudProviders({
      enableFreeCloud: true,
      env: { GROQ_API_KEY: "groq-test-key", GEMINI_API_KEY: "gemini-test-key" },
      groqBaseUrl: base + "/groq",
      geminiBaseUrl: base + "/gemini",
    });
    const groqOk = await routeModel({ goal: "x" }, { ollama: { enabled: true, infer: async () => ({ ok: false, code: "OLLAMA_UNAVAILABLE" }) }, computeMesh: { enabled: false }, groq: cloud.groq, gemini: cloud.gemini });
    assert.equal(groqOk.ok, true);
    assert.equal(groqOk.provider, "groq");

    const geminiOk = await routeModel({ goal: "x" }, { ollama: { enabled: false }, computeMesh: { enabled: false }, groq: cloud.groq, gemini: cloud.gemini });
    assert.equal(geminiOk.ok, true);
    assert.equal(geminiOk.provider, "gemini");

    const both = await routeModel({ goal: "x" }, { ollama: { enabled: false }, computeMesh: { enabled: false }, groq: cloud.groq, gemini: cloud.gemini });
    assert.equal(both.ok, false);
    assert.equal(both.status, "PAUSED_QUOTA");
    assert.equal(both.paid_fallback, false);
    assert.equal(JSON.stringify(both).includes("groq-test-key"), false);
    assert.equal(JSON.stringify(both).includes("gemini-test-key"), false);
  } finally {
    await close(server);
  }
});

test("channel hub allowlist, LINE signature, approval pause", async () => {
  const root = tmp();
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const toolRunner = new ToolRunner({ workspaceRoot: path.join(root, "ws"), auditPath });
    const memory = new MemoryStore(path.join(root, "memory"));
    const loop = new AutonomyLoop({
      toolRunner,
      memory,
      modelRouter: async (req) => ({
        ok: true,
        provider: "ollama",
        output: { steps: String(req.goal).includes("刪除") ? [{ tool: "delete_note", tier: "high_risk", args: { path: "a.md" } }] : [{ tool: "read_note", tier: "safe_read", args: { query: "ok" } }] },
      }),
    });
    const off = new ChannelHub({ enableChannels: false, allowedSenderIds: ["founder"], autonomyLoop: loop, audit: toolRunner });
    assert.equal((await off.handle({ platform: "telegram", payload: { senderId: "founder", text: "hi" } })).code, "CHANNELS_DISABLED");

    const hub = new ChannelHub({ enableChannels: true, allowedSenderIds: ["founder"], lineSecret: "line-secret", autonomyLoop: loop, audit: toolRunner });
    for (const platform of ["telegram", "discord"]) {
      const denied = await hub.handle({ platform, payload: { senderId: "stranger", text: "hi" } });
      assert.equal(denied.code, "SENDER_NOT_ALLOWED");
    }
    const linePayload = { events: [{ source: { userId: "stranger" }, message: { text: "hi" } }] };
    const raw = JSON.stringify(linePayload);
    const bad = await hub.handle({ platform: "line", payload: linePayload, rawBody: raw, signature: "bad" });
    assert.equal(bad.code, "INVALID_SIGNATURE");

    const goodPayload = { events: [{ source: { userId: "founder" }, message: { text: "整理筆記" } }] };
    const goodRaw = JSON.stringify(goodPayload);
    const sig = crypto.createHmac("sha256", "line-secret").update(goodRaw).digest("base64");
    const ok = await hub.handle({ platform: "line", payload: goodPayload, rawBody: goodRaw, signature: sig });
    assert.equal(ok.status, "COMPLETED", JSON.stringify(ok));

    const riskPayload = { message: { from: { id: "founder" }, text: "請刪除" } };
    const risk = await hub.handle({ platform: "telegram", payload: riskPayload });
    assert.equal(risk.status, "WAITING_APPROVAL");

    const audit = fs.readFileSync(auditPath, "utf8");
    assert.match(audit, /SENDER_NOT_ALLOWED/);
    assert.match(audit, /INVALID_SIGNATURE/);
    assert.match(audit, /CHANNELS_DISABLED/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("host file and shell tools", async () => {
  const root = tmp();
  try {
    const allowed = path.join(root, "allowed");
    fs.mkdirSync(allowed);
    fs.writeFileSync(path.join(allowed, "note.txt"), "hello-host");
    fs.writeFileSync(path.join(allowed, ".env"), "SECRET=1");
    const auditPath = path.join(root, "audit.jsonl");
    const runner = new ToolRunner({
      workspaceRoot: path.join(root, "ws"),
      auditPath,
      networkTools: { allowHostRoots: [allowed], enableShell: true },
    });
    const read = await runner.run({ tool: "host_file_read", args: { path: path.join(allowed, "note.txt") } });
    assert.equal(read.ok, true);
    assert.equal(read.output.text, "hello-host");

    const pending = await runner.run({ tool: "host_file_write", args: { path: path.join(allowed, "new.txt"), content: "written" } });
    assert.equal(pending.code, "APPROVAL_REQUIRED");
    assert.equal(fs.existsSync(path.join(allowed, "new.txt")), false);
    const wrote = await runner.run({ tool: "host_file_write", args: { path: path.join(allowed, "new.txt"), content: "written" }, approvalToken: "approval-ok" });
    assert.equal(wrote.ok, true);
    assert.equal(fs.readFileSync(path.join(allowed, "new.txt"), "utf8"), "written");

    const trav = await runner.run({ tool: "host_file_read", args: { path: path.join(allowed, "..", "outside.txt") } });
    assert.equal(trav.code, "PATH_OUTSIDE_ALLOWED_ROOT");
    for (const name of [".env", "id.key", ".gateway-token"]) {
      const sens = await runner.run({ tool: "host_file_read", args: { path: path.join(allowed, name) } });
      assert.equal(sens.code, "SENSITIVE_PATH_FORBIDDEN", name);
    }

    const off = new ToolRunner({ workspaceRoot: path.join(root, "ws2"), networkTools: { enableShell: false } });
    assert.equal((await off.run({ tool: "host_shell_exec", args: { command: "node", args: ["--version"] } })).code, "TOOL_DISABLED");

    const ver = await runner.run({ tool: "host_shell_exec", args: { command: "node", args: ["--version"] } });
    assert.equal(ver.ok, true, JSON.stringify(ver));
    assert.match(ver.output.stdout, /^v\d+/);

    const high = await runner.run({ tool: "host_shell_exec", args: { command: "node", args: ["-e", "console.log('approved-ok')"] } });
    assert.equal(high.status, "WAITING_APPROVAL");
    const approved = await runner.run({ tool: "host_shell_exec", args: { command: "node", args: ["-e", "console.log('approved-ok')"] }, approvalToken: "approval-ok" });
    assert.equal(approved.ok, true, JSON.stringify(approved));
    assert.equal(approved.output.exitCode, 0);
    assert.match(approved.output.stdout, /approved-ok/);

    const rm = await runner.run({ tool: "host_shell_exec", args: { command: "rm", args: ["-rf", "/"] } });
    assert.equal(rm.code, "COMMAND_FORBIDDEN");
    const env = await runner.run({ tool: "host_shell_exec", args: { command: "printenv", args: [] } });
    assert.equal(env.code, "COMMAND_FORBIDDEN");
    assert.match(fs.readFileSync(auditPath, "utf8"), /host_shell_exec/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("mcp bridge disabled and mock json-rpc", async () => {
  const root = tmp();
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const msg = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "content-type": "application/json" });
      if (msg.method === "tools/list") {
        res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "echo" }] } }));
        return;
      }
      res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "called" }] } }));
    });
  });
  const port = await listen(server);
  try {
    const auditPath = path.join(root, "audit.jsonl");
    const disabled = new McpBridge({ enableMcp: false, endpoint: "http://127.0.0.1:" + port });
    assert.equal((await disabled.listTools()).code, "TOOL_DISABLED");

    const mcp = new McpBridge({ enableMcp: true, endpoint: "http://127.0.0.1:" + port, defaultRisk: "high" });
    const runner = new ToolRunner({ workspaceRoot: path.join(root, "ws"), auditPath, networkTools: { mcp } });
    const listed = await runner.run({ tool: "mcp_list", args: {} });
    assert.equal(listed.ok, true);
    assert.equal(listed.output.tools[0].name, "echo");
    const waiting = await runner.run({ tool: "mcp_call", args: { name: "echo", arguments: {} } });
    assert.equal(waiting.status, "WAITING_APPROVAL");
    const called = await runner.run({ tool: "mcp_call", args: { name: "echo", arguments: {} }, approvalToken: "approval-ok" });
    assert.equal(called.ok, true, JSON.stringify(called));
    const audit = fs.readFileSync(auditPath, "utf8");
    assert.match(audit, /mcp_list/);
    assert.match(audit, /mcp_call/);
  } finally {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
