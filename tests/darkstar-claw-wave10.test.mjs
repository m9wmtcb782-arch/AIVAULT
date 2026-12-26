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
  globalThis.fetch = realFetch;
});
