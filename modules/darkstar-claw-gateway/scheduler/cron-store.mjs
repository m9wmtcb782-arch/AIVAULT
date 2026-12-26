// Persistent cron job store. Jobs live in <dataDir>/jobs.json and survive restarts.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const MIN_INTERVAL_MINUTES = 5;

function jobsPath(dataDir) {
  return path.join(dataDir, "jobs.json");
}

function readJobs(dataDir) {
  const file = jobsPath(dataDir);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed?.jobs) ? parsed.jobs : Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeJobs(dataDir, jobs) {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = jobsPath(dataDir);
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ jobs }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
}

export function validateJobInput(input = {}) {
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const goal = typeof input.goal === "string" ? input.goal.trim() : "";
  const intervalMinutes = input.intervalMinutes;
  if (!name) return { ok: false, code: "INVALID_NAME", error: "name must be a non-empty string" };
  if (!goal) return { ok: false, code: "INVALID_GOAL", error: "goal must be a non-empty string" };
  if (typeof intervalMinutes !== "number" || !Number.isFinite(intervalMinutes) || intervalMinutes < MIN_INTERVAL_MINUTES) {
    return { ok: false, code: "INVALID_INTERVAL", error: "intervalMinutes must be a finite number >= 5" };
  }
  return { ok: true, name, goal, intervalMinutes };
}

export class CronStore {
  constructor(dataDir) {
    if (!dataDir) throw new Error("DATA_DIR_REQUIRED");
    this.dataDir = dataDir;
  }

  listJobs() {
    return readJobs(this.dataDir);
  }

  createJob({ name, goal, intervalMinutes, enabled = true, nextRunAt } = {}) {
    const valid = validateJobInput({ name, goal, intervalMinutes });
    if (!valid.ok) return valid;
    const now = new Date();
    const job = {
      id: "job-" + crypto.randomUUID(),
      name: valid.name,
      goal: valid.goal,
      intervalMinutes: valid.intervalMinutes,
      enabled: enabled !== false,
      lastRunAt: null,
      nextRunAt: nextRunAt ?? now.toISOString(),
      lastOutcome: null,
      createdAt: now.toISOString(),
    };
    const jobs = readJobs(this.dataDir);
    jobs.push(job);
    writeJobs(this.dataDir, jobs);
    return { ok: true, job };
  }

  toggleJob(id) {
    const jobs = readJobs(this.dataDir);
    const job = jobs.find((item) => item.id === id);
    if (!job) return { ok: false, code: "NOT_FOUND" };
    job.enabled = !job.enabled;
    writeJobs(this.dataDir, jobs);
    return { ok: true, job };
  }

  deleteJob(id) {
    const jobs = readJobs(this.dataDir);
    const next = jobs.filter((item) => item.id !== id);
    if (next.length === jobs.length) return { ok: false, code: "NOT_FOUND" };
    writeJobs(this.dataDir, next);
    return { ok: true, id };
  }

  getDueJobs(now = Date.now()) {
    const ts = typeof now === "number" ? now : Date.parse(now);
    return readJobs(this.dataDir).filter((job) => {
      if (job.enabled !== true) return false;
      const due = Date.parse(job.nextRunAt ?? "");
      return Number.isFinite(due) && due <= ts;
    });
  }

  recordJobRun(id, { outcome, ranAt } = {}) {
    const jobs = readJobs(this.dataDir);
    const job = jobs.find((item) => item.id === id);
    if (!job) return { ok: false, code: "NOT_FOUND" };
    const when = ranAt ? new Date(ranAt) : new Date();
    const ranMs = when.getTime();
    job.lastRunAt = when.toISOString();
    job.lastOutcome = outcome ?? null;
    job.nextRunAt = new Date(ranMs + Number(job.intervalMinutes) * 60_000).toISOString();
    writeJobs(this.dataDir, jobs);
    return { ok: true, job };
  }
}
