import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { loadSkillFile } from "../modules/darkstar-claw-gateway/skill-loader.mjs";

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

const here = path.dirname(fileURLToPath(import.meta.url));
const skillsDir = path.resolve(here, "../modules/darkstar-claw-gateway/skills");
function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), "claw9-")); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

test("draft_email writes json and md", async () => {
  const root = tmp();
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: root });
  try {
    const res = await fetch("http://127.0.0.1:" + started.port + "/api/tools", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ tool: "draft_email", args: { to: "Founder@Example.com", subject: "草稿", body: "內容" } }),
    });
    const body = await res.json();
    assert.equal(body.ok, true, JSON.stringify(body));
    const files = fs.readdirSync(path.join(root, "drafts"));
    assert.equal(files.filter((f) => f.endsWith(".json")).length, 1);
    assert.equal(files.filter((f) => f.endsWith(".md")).length, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(root, "drafts", files.find((f) => f.endsWith(".json"))), "utf8"));
    assert.equal(saved.to, "founder@example.com");
    assert.match(fs.readFileSync(path.join(root, "audit.jsonl"), "utf8"), /draft_email/);
  } finally {
    await close(started.server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("send_email approval, allowlist, rejection, secret hygiene", async () => {
  const root = tmp();
  const calls = [];
  const secret = "smtp-pass-test-value";
  const started = await startConsoleServer({
    host: "127.0.0.1",
    port: 0,
    dataDir: root,
    enableEmail: true,
    allowEmailTo: ["founder@example.com"],
    emailTransport: async (message) => { calls.push(message.to); return { ok: true }; },
  });
  started.runtime.toolRunner.networkTools.env = { DARKSTAR_SMTP_PASS: secret };
  const base = "http://127.0.0.1:" + started.port;
  const post = (url, body) => fetch(base + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const stranger = await (await post("/api/tools", { tool: "send_email", args: { to: "stranger@example.com", subject: "s", body: "b" } })).json();
    assert.equal(stranger.code, "RECIPIENT_NOT_ALLOWED");
    assert.equal(calls.length, 0);

    const waiting = await (await post("/api/tools", { tool: "send_email", args: { to: "Founder@Example.com", subject: "s", body: "b" } })).json();
    assert.equal(waiting.status, "WAITING_APPROVAL", JSON.stringify(waiting));
    assert.ok(waiting.approvalId);
    assert.equal(calls.length, 0);

    const approved = await (await post("/api/approvals/" + waiting.approvalId, { decision: "approve" })).json();
    assert.equal(approved.status, "APPROVED", JSON.stringify(approved));
    assert.equal(calls.length, 1);
    assert.equal(JSON.stringify(approved).includes(secret), false);

    const waiting2 = await (await post("/api/tools", { tool: "send_email", args: { to: "founder@example.com", subject: "s", body: "b" } })).json();
    const rejected = await (await post("/api/approvals/" + waiting2.approvalId, { decision: "reject" })).json();
    assert.equal(rejected.status, "REJECTED");
    assert.equal(calls.length, 1);

    const audit = fs.readFileSync(path.join(root, "audit.jsonl"), "utf8");
    assert.match(audit, /RECIPIENT_NOT_ALLOWED/);
    assert.match(audit, /REJECTED/);
    assert.equal(audit.includes(secret), false);

    const health = await (await fetch(base + "/health")).json();
    const state = await (await fetch(base + "/api/state")).json();
    assert.equal(health.capabilities.email, true);
    assert.equal(state.capabilities.email, true);
    assert.equal(JSON.stringify(health.capabilities).includes(secret), false);
  } finally {
    await close(started.server);
  }

  const offDir = tmp();
  const off = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir: offDir });
  try {
    const disabled = await (await fetch("http://127.0.0.1:" + off.port + "/api/tools", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ tool: "send_email", args: { to: "founder@example.com", subject: "s", body: "b" } }) })).json();
    assert.equal(disabled.code, "TOOL_DISABLED");
    assert.match(fs.readFileSync(path.join(offDir, "audit.jsonl"), "utf8"), /TOOL_DISABLED/);
    const health = await (await fetch("http://127.0.0.1:" + off.port + "/health")).json();
    assert.equal(health.capabilities.email, false);
  } finally {
    await close(off.server);
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(offDir, { recursive: true, force: true });
  }
});

test("email skill parses and six skills exist", () => {
  const ids = fs.readdirSync(skillsDir).filter((n) => fs.existsSync(path.join(skillsDir, n, "SKILL.md")));
  assert.equal(ids.length, 7);
  const parsed = loadSkillFile(path.join(skillsDir, "email-correspondence", "SKILL.md"));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.skill.flags, []);
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
