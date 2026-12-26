import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";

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

function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

const endpoints = [
  ["GET", "/api/state"],
  ["POST", "/api/goals", { goal: "整理筆記" }],
  ["GET", "/api/audit"],
  ["GET", "/api/memory/search?q=test"],
  ["GET", "/api/drafts"],
  ["GET", "/api/experiences/stats"],
  ["GET", "/api/jobs"],
  ["POST", "/api/jobs", { name: "n", goal: "g", intervalMinutes: 5 }],
  ["POST", "/api/jobs/nonexistent/toggle", {}],
  ["POST", "/api/jobs/nonexistent/delete", {}],
  ["POST", "/api/heartbeat", {}],
  ["POST", "/api/tools", { tool: "draft_email", args: { to: "a@example.com", subject: "s", body: "b" } }],
  ["POST", "/api/approvals/nonexistent", { decision: "approve" }],
  ["POST", "/api/approvals/nonexistent", { decision: "reject" }],
];

test("protected endpoints reject missing and wrong bearer tokens", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw16-auth-"));
  const token = "wave15-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, allowOrigins: ["https://aivault.example"] });
  const base = "http://127.0.0.1:" + started.port;
  try {
    for (const [method, url, body] of endpoints) {
      const missing = await fetch(base + url, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      assert.equal(missing.status, 401, method + " " + url + " missing");
      const wrong = await fetch(base + url, { method, headers: { "content-type": "application/json", authorization: "Bearer wrong-token-xyz" }, body: body ? JSON.stringify(body) : undefined });
      assert.equal(wrong.status, 401, method + " " + url + " wrong");
    }
  } finally {
    await close(started.server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("disallowed origin gets no CORS header", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw16-cors-"));
  const token = "wave15-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, allowOrigins: ["https://aivault.example"] });
  const base = "http://127.0.0.1:" + started.port;
  const evil = "https://evil.example.com";
  try {
    const preflight = await fetch(base + "/api/state", { method: "OPTIONS", headers: { origin: evil } });
    assert.equal(preflight.status, 403);
    assert.equal(preflight.headers.get("access-control-allow-origin"), null);
    for (const url of ["/api/state", "/api/memory/search?q=test", "/api/drafts", "/api/experiences/stats", "/api/jobs", "/api/audit"]) {
      const res = await fetch(base + url, { headers: { origin: evil, authorization: "Bearer " + token } });
      assert.equal(res.headers.get("access-control-allow-origin"), null, url);
    }
  } finally {
    await close(started.server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("oversized bodies return 413 and server stays healthy", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw16-413-"));
  const token = "wave15-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token });
  const base = "http://127.0.0.1:" + started.port;
  const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
  const big = JSON.stringify({ goal: "x".repeat(300 * 1024), tool: "draft_email", args: { blob: "y".repeat(300 * 1024) } });
  assert.ok(Buffer.byteLength(big) > 256 * 1024);
  try {
    for (const url of ["/api/goals", "/api/tools"]) {
      const res = await fetch(base + url, { method: "POST", headers: auth, body: big });
      assert.equal(res.status, 413, url);
      const body = await res.json();
      assert.equal(body.code, "PAYLOAD_TOO_LARGE");
      assert.equal(body.maxBytes, 262144);
    }
    const health = await fetch(base + "/health", { headers: { authorization: "Bearer " + token } });
    assert.equal(health.status, 200);
    const small = await fetch(base + "/api/jobs", { headers: { authorization: "Bearer " + token } });
    assert.equal(small.status, 200);
  } finally {
    await close(started.server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("path traversal and sensitive files are rejected", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claw16-path-"));
  const workspace = path.join(root, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(root, ".env"), "SECRET=do-not-leak");
  const runner = new ToolRunner({
    workspaceRoot: workspace,
    auditPath: path.join(root, "audit.jsonl"),
    networkTools: { enableShell: false, allowHostRoots: [root] },
  });
  const probes = ["../../etc/passwd", "%2e%2e/%2e%2e/etc/passwd", ".env", ".env.local", ".gateway-token"];
  try {
    for (const probe of probes) {
      for (const tool of ["host_file_read", "host_file_write"]) {
        const result = await runner.run({ agent: "darkstar", tool, args: { path: probe, content: "x" }, approval: { approved: true, decisionId: "decision-sec" } });
        assert.equal(result.ok, false, tool + " " + probe + " " + JSON.stringify(result));
        assert.equal(JSON.stringify(result).includes("do-not-leak"), false);
        assert.equal(JSON.stringify(result).includes("root:"), false);
      }
      const read = await runner.run({ agent: "darkstar", tool: "read_note", tier: "safe_read", args: { path: probe } });
      assert.equal(read.ok, false, "read_note " + probe + " " + JSON.stringify(read));
      assert.equal(JSON.stringify(read).includes("root:"), false);
      const write = await runner.run({ agent: "darkstar", tool: "write_note", tier: "local_write", args: { path: probe, content: "x" } });
      assert.equal(write.ok, false, "write_note " + probe + " " + JSON.stringify(write));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("chunked body over 256KB returns 413 without content-length", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw17-chunk-"));
  const token = "wave15-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token });
  try {
    const result = await new Promise((resolve, reject) => {
      const req = http.request({
        host: "127.0.0.1",
        port: started.port,
        path: "/api/goals",
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          "transfer-encoding": "chunked",
        },
      }, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8"), headers: req.getHeader("content-length") }));
      });
      req.on("error", reject);
      const piece = "x".repeat(32 * 1024);
      let sent = 0;
      const pump = () => {
        if (sent >= 10) { req.end(); return; }
        sent += 1;
        req.write(piece, pump);
      };
      pump();
    });
    assert.equal(result.headers, undefined);
    assert.equal(result.status, 413, result.body);
    const body = JSON.parse(result.body);
    assert.equal(body.ok, false);
    assert.equal(body.code, "PAYLOAD_TOO_LARGE");
    const health = await fetch("http://127.0.0.1:" + started.port + "/health", { headers: { authorization: "Bearer " + token } });
    assert.equal(health.status, 200);
  } finally {
    await close(started.server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
