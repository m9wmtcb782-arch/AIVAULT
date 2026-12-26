import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { CronStore } from "../modules/darkstar-claw-gateway/scheduler/cron-store.mjs";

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

test("persistent cron jobs, heartbeat runs, pause, delete, validation, auth", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "claw13-"));
  const goals = [];
  const mock = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const prompt = String(payload.messages?.[0]?.content ?? "");
      const goal = prompt.split("\n").filter((l) => l.startsWith("目標：")).pop() ?? prompt;
      goals.push(goal);
      const plan = goal.includes("刪除")
        ? { steps: [{ tool: "delete_note", args: { path: "notes/victim.md" } }] }
        : { steps: [{ tool: "read_note", tier: "safe_read", args: { query: "ok" } }] };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { content: JSON.stringify(plan) } }));
    });
  });
  const mockPort = await listen(mock);
  const token = "wave12-token";
  const ollamaUrl = "http://127.0.0.1:" + mockPort + "/api/chat";
  let started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, ollamaUrl });
  let base = "http://127.0.0.1:" + started.port;
  const auth = { authorization: "Bearer " + token, "content-type": "application/json" };
  try {
    assert.equal((await fetch(base + "/api/jobs")).status, 401);
    assert.equal((await fetch(base + "/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "n", goal: "g", intervalMinutes: 5 }) })).status, 401);

    for (const bad of [
      { name: "", goal: "整理筆記", intervalMinutes: 5 },
      { name: "任務", goal: "  ", intervalMinutes: 5 },
      { name: "任務", goal: "整理筆記", intervalMinutes: 4 },
      { name: "任務", goal: "整理筆記", intervalMinutes: 0 },
      { name: "任務", goal: "整理筆記", intervalMinutes: -1 },
    ]) {
      const res = await fetch(base + "/api/jobs", { method: "POST", headers: auth, body: JSON.stringify(bad) });
      assert.equal(res.status, 400, JSON.stringify(bad));
      const body = await res.json();
      assert.equal(body.ok, false);
    }

    const createdRes = await fetch(base + "/api/jobs", { method: "POST", headers: auth, body: JSON.stringify({ name: "晨間整理", goal: "整理本地筆記", intervalMinutes: 15 }) });
    assert.equal(createdRes.status, 201);
    const created = await createdRes.json();
    assert.equal(created.ok, true);
    assert.equal(created.job.name, "晨間整理");
    assert.equal(created.job.enabled, true);
    const jobId = created.job.id;
    const persisted = JSON.parse(fs.readFileSync(path.join(dataDir, "jobs.json"), "utf8"));
    assert.equal(persisted.jobs.some((j) => j.id === jobId), true);

    await close(started.server);
    started = await startConsoleServer({ host: "127.0.0.1", port: 0, dataDir, token, ollamaUrl });
    base = "http://127.0.0.1:" + started.port;
    const afterRestart = await (await fetch(base + "/api/jobs", { headers: auth })).json();
    assert.equal(afterRestart.count, 1);
    assert.equal(afterRestart.jobs[0].id, jobId);

    const store = new CronStore(dataDir);
    const past = new Date(Date.now() - 60_000).toISOString();
    const jobs = store.listJobs();
    jobs[0].nextRunAt = past;
    fs.writeFileSync(path.join(dataDir, "jobs.json"), JSON.stringify({ jobs }, null, 2));

    const before = goals.length;
    const hb = await started.runtime.heartbeat.runOnce({ now: Date.now() });
    const ran = store.listJobs().find((j) => j.id === jobId);
    assert.ok(ran.lastRunAt, JSON.stringify(hb));
    assert.equal(ran.lastOutcome, "COMPLETED");
    assert.ok(Date.parse(ran.nextRunAt) > Date.parse(ran.lastRunAt));
    assert.equal(goals.slice(before).some((g) => g.includes("整理本地筆記")), true, goals.join(" | "));
    const audit = fs.readFileSync(path.join(dataDir, "audit.jsonl"), "utf8");
    assert.match(audit, /cron_job/);
    assert.match(audit, /"decision":"RUN"/);

    const toggled = await (await fetch(base + "/api/jobs/" + jobId + "/toggle", { method: "POST", headers: auth, body: "{}" })).json();
    assert.equal(toggled.job.enabled, false);
    const pausedJobs = store.listJobs();
    pausedJobs[0].nextRunAt = past;
    fs.writeFileSync(path.join(dataDir, "jobs.json"), JSON.stringify({ jobs: pausedJobs }, null, 2));
    const lastRun = store.listJobs()[0].lastRunAt;
    const goalsBeforePause = goals.filter((g) => g.includes("整理本地筆記")).length;
    await started.runtime.heartbeat.runOnce({ now: Date.now() });
    const paused = store.listJobs()[0];
    assert.equal(paused.enabled, false);
    assert.equal(paused.lastRunAt, lastRun);
    assert.equal(goals.filter((g) => g.includes("整理本地筆記")).length, goalsBeforePause);

    const missingToggle = await fetch(base + "/api/jobs/no-such/toggle", { method: "POST", headers: auth, body: "{}" });
    assert.equal(missingToggle.status, 404);
    const deleted = await fetch(base + "/api/jobs/" + jobId + "/delete", { method: "POST", headers: auth, body: "{}" });
    assert.equal(deleted.status, 200);
    const listed = await (await fetch(base + "/api/jobs", { headers: auth })).json();
    assert.equal(listed.count, 0);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dataDir, "jobs.json"), "utf8")).jobs.length, 0);
    const missingDelete = await fetch(base + "/api/jobs/" + jobId + "/delete", { method: "POST", headers: auth, body: "{}" });
    assert.equal(missingDelete.status, 404);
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
