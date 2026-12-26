import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";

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
const repo = path.resolve(here, "..");
function listen(server) { return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

test("goal prompt includes SOUL, memory, email skill and draft_email writes model content", async () => {
  const prompts = [];
  const subject = "模型產生的主旨-" + Date.now();
  const body = "模型產生的內文：請確認 AIVAULT 進度。";
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      prompts.push(String(payload.messages?.[0]?.content ?? ""));
      const plan = { steps: [{ tool: "draft_email", args: { to: "founder@example.com", subject, body } }], summary: "draft" };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ model: payload.model, message: { content: JSON.stringify(plan) } }));
    });
  });
  const mockPort = await listen(mock);
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw10-"));
  fs.mkdirSync(path.join(dataDir, "agents", "darkstar"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "agents", "darkstar", "MEMORY.md"), "AIVAULT 開創者要求暗星整理進度，並準備電子郵件草稿。\n");
  const token = "wave9-token";
  const started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, ollamaUrl: "http://127.0.0.1:" + mockPort + "/api/chat" });
  try {
    const res = await fetch("http://127.0.0.1:" + started.port + "/api/goals", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + token },
      body: JSON.stringify({ goal: "請幫我寫一封電子郵件草稿給 founder@example.com，說明 AIVAULT 進度" }),
    });
    const out = await res.json();
    assert.equal(out.status, "COMPLETED", JSON.stringify(out));
    assert.equal(prompts.length, 1);
    const soul = fs.readFileSync(path.join(repo, "modules/darkstar-claw-gateway/personas/darkstar/SOUL.md"), "utf8");
    const soulLine = soul.split("\n").map((l) => l.trim()).find((l) => l.includes("暗星") && l.length > 4);
    assert.ok(prompts[0].includes(soulLine), "soul missing");
    assert.ok(prompts[0].includes("AIVAULT 開創者要求暗星整理進度"), "memory missing");
    assert.ok(prompts[0].includes("email-correspondence"), "skill missing");
    assert.ok(prompts[0].includes("draft_email"), "draft tool missing");

    const drafts = fs.readdirSync(path.join(dataDir, "drafts"));
    const jsonName = drafts.find((f) => f.endsWith(".json"));
    const mdName = drafts.find((f) => f.endsWith(".md"));
    assert.ok(jsonName && mdName);
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, "drafts", jsonName), "utf8"));
    assert.equal(saved.subject, subject);
    assert.equal(saved.body, body);
    assert.equal(saved.to, "founder@example.com");
    assert.ok(fs.readFileSync(path.join(dataDir, "drafts", mdName), "utf8").includes(body));
    assert.match(fs.readFileSync(path.join(dataDir, "audit.jsonl"), "utf8"), /draft_email/);
  } finally {
    await close(started.server);
    await close(mock);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("start-mac-local.sh forwards extra arguments", () => {
  const script = path.join(repo, "modules/darkstar-claw-gateway/scripts/start-mac-local.sh");
  const text = fs.readFileSync(script, "utf8");
  assert.ok(text.includes('"$@"'));
  const bash = spawnSync("bash", ["-n", script], { encoding: "utf8" });
  assert.equal(bash.status, 0, bash.stderr);
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
