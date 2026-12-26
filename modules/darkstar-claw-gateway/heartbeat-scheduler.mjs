// Heartbeat scheduler. Parses HEARTBEAT.md and runs the autonomy loop only when work exists.
import fs from "node:fs";

export function parseHeartbeat(markdown) {
  const text = String(markdown ?? "");
  const fm = text.match(/^---\n([\s\S]*?)\n---/);
  const meta = {};
  if (fm) {
    for (const line of fm[1].split("\n")) {
      const m = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
      if (m) meta[m[1]] = m[2].trim();
    }
  }
  const items = [];
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*-\s*\[( |x|X)\]\s*(.+)$/);
    if (m) items.push({ done: m[1].toLowerCase() === "x", text: m[2].trim() });
  }
  const goals = [];
  const goalSection = text.split(/^##\s*待辦目標\s*$/m)[1] ?? "";
  for (const line of goalSection.split("\n")) {
    const m = line.match(/^\s*-\s*(.+)$/);
    if (!m) continue;
    const g = m[1].trim();
    if (!g || g === "（無）" || g === "(無)" || g === "無") continue;
    goals.push(g);
  }
  const pendingItems = items.filter((i) => !i.done);
  return {
    interval: meta.interval ?? "30m",
    quietWhenIdle: meta.quietWhenIdle !== "false",
    agent: meta.agent ?? "darkstar",
    items,
    pendingItems,
    goals,
    actionable: pendingItems.length > 0 || goals.length > 0,
  };
}

export function intervalToMs(interval) {
  const m = String(interval ?? "30m").match(/^(\d+)\s*(ms|s|m|h)$/);
  if (!m) return 30 * 60 * 1000;
  const n = Number(m[1]);
  return { ms: n, s: n * 1000, m: n * 60 * 1000, h: n * 3600 * 1000 }[m[2]];
}

export class HeartbeatScheduler {
  constructor({ heartbeatPath, heartbeatText, autonomyLoop, onTick, cronStore, auditPath } = {}) {
    this.heartbeatPath = heartbeatPath;
    this.heartbeatText = heartbeatText;
    this.autonomyLoop = autonomyLoop;
    this.onTick = onTick;
    this.cronStore = cronStore ?? null;
    this.auditPath = auditPath ?? null;
    this.timer = null;
    this.modelCalls = 0;
  }

  #audit(record) {
    if (!this.auditPath) return;
    try { fs.appendFileSync(this.auditPath, JSON.stringify(record) + "\n", "utf8"); } catch {}
  }

  async runDueJobs(now = Date.now()) {
    if (!this.cronStore || !this.autonomyLoop) return [];
    const due = this.cronStore.getDueJobs(now);
    const runs = [];
    for (const job of due) {
      const loop = await this.autonomyLoop.run(job.goal);
      const ranAt = new Date(typeof now === "number" ? now : Date.parse(now)).toISOString();
      const recorded = this.cronStore.recordJobRun(job.id, { outcome: loop.status ?? (loop.ok ? "COMPLETED" : "FAILED"), ranAt });
      const entry = {
        timestamp: new Date().toISOString(),
        tool: "cron_job",
        decision: "RUN",
        outcome: loop.status ?? null,
        code: loop.code ?? null,
        jobId: job.id,
        name: job.name,
        paid_fallback: loop.paid_fallback === true,
      };
      this.#audit(entry);
      runs.push({ job: recorded.job ?? job, status: loop.status, loop });
    }
    return runs;
  }

  load() {
    const text = this.heartbeatText ?? (this.heartbeatPath ? fs.readFileSync(this.heartbeatPath, "utf8") : "");
    return parseHeartbeat(text);
  }

  async runOnce(options = {}) {
    const now = options.now ?? Date.now();
    const cronRuns = await this.runDueJobs(now);
    const hb = this.load();
    if (!hb.actionable) {
      if (cronRuns.length) {
        const waiting = cronRuns.find((r) => r.status === "WAITING_APPROVAL");
        return { ok: true, status: waiting ? "WAITING_APPROVAL" : cronRuns[cronRuns.length - 1].status, modelCalls: cronRuns.length, noise: 0, interval: hb.interval, cronRuns, loop: waiting?.loop ?? cronRuns[cronRuns.length - 1].loop };
      }
      return { ok: true, status: "IDLE_SILENT", modelCalls: 0, noise: 0, interval: hb.interval, cronRuns };
    }
    const goal = hb.goals[0] ?? hb.pendingItems.map((i) => i.text).join("；");
    if (!this.autonomyLoop) return { ok: false, status: "AUTONOMY_LOOP_MISSING", goal };
    const result = await this.autonomyLoop.run(goal);
    return { ok: result.ok, status: result.status, goal, loop: result, modelCalls: 1 + cronRuns.length, cronRuns };
  }

  start() {
    if (this.timer) return { ok: true, already: true };
    const ms = intervalToMs(this.load().interval);
    this.timer = setInterval(() => { this.runOnce().then((r) => this.onTick?.(r)).catch(() => {}); }, ms);
    if (typeof this.timer.unref === "function") this.timer.unref();
    return { ok: true, intervalMs: ms };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    return { ok: true, stopped: true };
  }
}
