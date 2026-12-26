import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ToolRunner } from "../modules/darkstar-claw-gateway/tool-runner.mjs";
import { AutonomyLoop } from "../modules/darkstar-claw-gateway/autonomy-loop.mjs";
import { HeartbeatScheduler, parseHeartbeat } from "../modules/darkstar-claw-gateway/heartbeat-scheduler.mjs";
import { SubagentOrchestrator } from "../modules/darkstar-claw-gateway/subagent-orchestrator.mjs";
import { MemoryStore } from "../modules/darkstar-claw-gateway/memory-store.mjs";

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input) => {
  external.push(String(input));
  throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST");
};

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..");

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "darkstar-claw-auto-"));
}

test("tool-runner tiers, traversal, approval, secret-free audit", async () => {
  const root = tmp();
  try {
    const workspace = path.join(root, "ws");
    fs.mkdirSync(workspace);
    const runner = new ToolRunner({ workspaceRoot: workspace });
    const read = await runner.run({ agent: "darkstar", tool: "read_note", tier: "safe_read", args: { query: "status" } });
    assert.equal(read.ok, true);

    const write = await runner.run({ agent: "darkstar", tool: "write_note", tier: "local_write", args: { path: "notes/a.md", content: "ok" } });
    assert.equal(write.ok, true);
    assert.equal(fs.readFileSync(path.join(workspace, "notes/a.md"), "utf8"), "ok");

    const trav = await runner.run({ agent: "darkstar", tool: "write_note", tier: "local_write", args: { path: "../escape.md", content: "no" } });
    assert.equal(trav.ok, false);
    assert.equal(trav.code, "PATH_TRAVERSAL_BLOCKED");

    const outside = await runner.run({ agent: "darkstar", tool: "write_note", tier: "local_write", args: { path: path.join(root, "outside.md"), content: "no" } });
    assert.equal(outside.code, "PATH_TRAVERSAL_BLOCKED");

    const link = path.join(workspace, "link");
    fs.symlinkSync(root, link);
    const sym = await runner.run({ agent: "darkstar", tool: "write_note", tier: "local_write", args: { path: "link/escaped.md", content: "no" } });
    assert.equal(sym.code, "PATH_TRAVERSAL_BLOCKED");

    const blocked = await runner.run({ agent: "darkstar", tool: "delete_file", tier: "high_risk", args: { path: "notes/a.md", apiKey: "sk-secretvalue123", password: "hunter2" } });
    assert.equal(blocked.ok, false);
    assert.equal(blocked.code, "APPROVAL_REQUIRED");

    const allowed = await runner.run({ agent: "darkstar", tool: "delete_file", tier: "high_risk", args: { path: "notes/a.md" }, approvalToken: "approval-ok" });
    assert.equal(allowed.ok, true);

    const denyRunner = new ToolRunner({ workspaceRoot: workspace, highRiskMode: "deny" });
    const denied = await denyRunner.run({ agent: "darkstar", tool: "send_message", tier: "high_risk", args: {} });
    assert.equal(denied.code, "HIGH_RISK_DENIED");

    const dump = JSON.stringify(runner.getAuditLog());
    assert.equal(dump.includes("sk-secretvalue123"), false);
    assert.equal(dump.includes("hunter2"), false);
    assert.ok(dump.includes("[REDACTED]"));
    const entry = runner.getAuditLog()[0];
    for (const k of ["timestamp", "agent", "tool", "tier", "decision", "outcome", "durationMs"]) assert.ok(k in entry, k);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function planner(steps) {
  return async () => ({ ok: true, provider: "ollama", output: { steps } });
}

test("autonomy loop completes and persists; stops on loop, maxSteps, quota, approval", async () => {
  const root = tmp();
  try {
    const memory = new MemoryStore(path.join(root, "memory"));
    const toolRunner = new ToolRunner({ workspaceRoot: path.join(root, "ws") });
    const loop = new AutonomyLoop({
      modelRouter: planner([
        { tool: "read_note", tier: "safe_read", args: { query: "a" } },
        { tool: "write_note", tier: "local_write", args: { path: "done.md", content: "done" } },
      ]),
      toolRunner,
      memory,
    });
    const done = await loop.run("整理本地筆記");
    assert.equal(done.status, "COMPLETED");
    assert.match(memory.readMemory("darkstar"), /COMPLETED/);

    const looping = new AutonomyLoop({
      modelRouter: planner([
        { tool: "read_note", tier: "safe_read", args: { query: "same" } },
        { tool: "read_note", tier: "safe_read", args: { query: "same" } },
        { tool: "read_note", tier: "safe_read", args: { query: "same" } },
      ]),
      toolRunner,
      memory,
      repeatThreshold: 2,
    });
    const looped = await looping.run("重複");
    assert.equal(looped.status, "STOPPED_LOOP_DETECTED");

    const capped = new AutonomyLoop({
      modelRouter: planner([
        { tool: "read_note", tier: "safe_read", args: { query: "1" } },
        { tool: "read_note", tier: "safe_read", args: { query: "2" } },
        { tool: "read_note", tier: "safe_read", args: { query: "3" } },
      ]),
      toolRunner,
      memory,
      maxSteps: 2,
    });
    const stopped = await capped.run("太多步驟");
    assert.equal(stopped.status, "STOPPED_MAX_STEPS");

    const quota = new AutonomyLoop({
      modelRouter: async () => ({ ok: false, code: "QUOTA_EXHAUSTED", paid_fallback: false, trace: [{ provider: "ollama", result: "UNAVAILABLE" }] }),
      toolRunner,
      memory,
    });
    const paused = await quota.run("額度用盡");
    assert.equal(paused.status, "PAUSED_QUOTA");
    assert.equal(paused.paid_fallback, false);
    assert.match(memory.readMemory("darkstar"), /PAUSED_QUOTA/);

    const waiting = new AutonomyLoop({
      modelRouter: planner([{ tool: "delete_file", tier: "high_risk", args: { path: "done.md" } }]),
      toolRunner,
      memory,
    });
    const wait = await waiting.run("刪除檔案");
    assert.equal(wait.status, "WAITING_APPROVAL");
    assert.equal(wait.checkpoint.pending.tool, "delete_file");
    assert.match(memory.readMemory("darkstar"), /WAITING_APPROVAL/);
    assert.equal(fs.existsSync(path.join(root, "ws", "done.md")), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("heartbeat triggers loop when pending and stays silent when idle", async () => {
  const root = tmp();
  try {
    const hbPath = path.join(repo, "modules/darkstar-claw-gateway/personas/darkstar/HEARTBEAT.md");
    const parsed = parseHeartbeat(fs.readFileSync(hbPath, "utf8"));
    assert.equal(parsed.interval, "30m");
    assert.equal(parsed.quietWhenIdle, true);

    let calls = 0;
    const memory = new MemoryStore(path.join(root, "memory"));
    const toolRunner = new ToolRunner({ workspaceRoot: path.join(root, "ws") });
    const loop = new AutonomyLoop({
      modelRouter: async () => { calls += 1; return { ok: true, provider: "ollama", output: { steps: [{ tool: "read_note", tier: "safe_read", args: { query: "todo" } }] } }; },
      toolRunner,
      memory,
    });
    const busy = new HeartbeatScheduler({
      heartbeatText: "---\ninterval: 15m\nquietWhenIdle: true\n---\n\n## 待辦目標\n- 檢查本地待辦\n",
      autonomyLoop: loop,
    });
    const ran = await busy.runOnce();
    assert.equal(ran.status, "COMPLETED");
    assert.equal(calls, 1);

    const idle = new HeartbeatScheduler({
      heartbeatText: "---\ninterval: 30m\nquietWhenIdle: true\n---\n\n## 檢查項目\n- [x] 已完成\n\n## 待辦目標\n- （無）\n",
      autonomyLoop: loop,
    });
    const quiet = await idle.runOnce();
    assert.equal(quiet.status, "IDLE_SILENT");
    assert.equal(quiet.modelCalls, 0);
    assert.equal(quiet.noise, 0);
    assert.equal(calls, 1);
    const started = idle.start();
    assert.equal(started.ok, true);
    assert.equal(idle.stop().stopped, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("subagent orchestrator allowlist, cycle, maxDepth", async () => {
  const config = {
    agents: {
      list: [
        { id: "darkstar", default: true, subagents: { allowAgents: ["helper"] } },
        { id: "helper", subagents: { allowAgents: ["darkstar", "helper"] } },
        { id: "outsider", subagents: { allowAgents: [] } },
      ],
    },
  };
  const orch = new SubagentOrchestrator({ config, maxDepth: 2, runner: async ({ targetAgentId, task }) => ({ targetAgentId, task, done: true }) });
  const ok = await orch.sessionsSpawn({ parentAgentId: "darkstar", targetAgentId: "helper", task: "整理" });
  assert.equal(ok.ok, true);
  assert.equal(ok.result.done, true);

  const rejected = await orch.sessionsSpawn({ parentAgentId: "darkstar", targetAgentId: "outsider", task: "x" });
  assert.equal(rejected.code, "SUBAGENT_NOT_ALLOWLISTED");

  const cycle = await orch.sessionsSpawn({ parentAgentId: "darkstar", targetAgentId: "helper", chain: ["helper"], depth: 0 });
  assert.equal(cycle.code, "SUBAGENT_CYCLE_DETECTED");

  const deep = await orch.sessionsSpawn({ parentAgentId: "darkstar", targetAgentId: "helper", depth: 2 });
  assert.equal(deep.code, "MAX_DEPTH_EXCEEDED");
});

test("cli --dry-run exits 0", () => {
  const r = spawnSync(process.execPath, ["modules/darkstar-claw-gateway/cli.mjs", "--dry-run"], { cwd: repo, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const body = JSON.parse(r.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.externalNetworkCalls, 0);
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
