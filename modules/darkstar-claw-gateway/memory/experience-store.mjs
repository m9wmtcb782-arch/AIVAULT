// Experience dataset and lessons. Secrets are redacted before any write.
import fs from "node:fs";
import path from "node:path";
import { redactSecrets } from "../tool-runner.mjs";

const EXTRA = [
  /gsk_[A-Za-z0-9_-]{6,}/g,
  /\b(password|passwd|token|api[_-]?key|secret)\s*[=:]\s*\S+/gi,
  /tok_[A-Za-z0-9_-]{4,}/g,
];

export function redactExperience(value) {
  const base = redactSecrets(value);
  if (typeof base === "string") {
    let out = base;
    for (const re of EXTRA) out = out.replace(re, "[REDACTED]");
    return out;
  }
  if (Array.isArray(base)) return base.map(redactExperience);
  if (base && typeof base === "object") {
    const out = {};
    for (const [k, v] of Object.entries(base)) out[k] = redactExperience(v);
    return out;
  }
  return base;
}

function experiencesPath(dataDir) {
  return path.join(dataDir, "datasets", "experiences.jsonl");
}

function lessonsPath(dataDir) {
  return path.join(dataDir, "agents", "darkstar", "LESSONS.md");
}

export function recordExperience(dataDir, entry = {}) {
  if (!dataDir) return { ok: false, code: "DATA_DIR_REQUIRED" };
  const record = redactExperience({
    timestamp: entry.timestamp ?? new Date().toISOString(),
    goal: entry.goal ?? "",
    plan_summary: entry.plan_summary ?? "",
    outcome: entry.outcome ?? "UNKNOWN",
    feedback: entry.feedback ?? "",
    model_provider: entry.model_provider ?? "",
  });
  const file = experiencesPath(dataDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(record) + "\n", "utf8");
  const lesson = redactExperience("- " + record.timestamp + "｜" + record.outcome + "｜" + String(record.goal).slice(0, 120) + (record.feedback ? "｜回饋：" + String(record.feedback).slice(0, 80) : ""));
  const lessons = lessonsPath(dataDir);
  fs.mkdirSync(path.dirname(lessons), { recursive: true });
  fs.appendFileSync(lessons, lesson + "\n", "utf8");
  return { ok: true, record };
}

export function getExperienceStats(dataDir) {
  const file = experiencesPath(dataDir);
  const empty = { total: 0, byOutcome: {}, byProvider: {}, lessonsCount: 0, lastRecordedAt: null };
  if (!dataDir || !fs.existsSync(file)) return empty;
  const rows = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter(Boolean);
  const byOutcome = {};
  const byProvider = {};
  for (const row of rows) {
    const outcome = String(row.outcome ?? "UNKNOWN");
    const provider = String(row.model_provider || "unknown");
    byOutcome[outcome] = (byOutcome[outcome] ?? 0) + 1;
    byProvider[provider] = (byProvider[provider] ?? 0) + 1;
  }
  const lessons = lessonsPath(dataDir);
  const lessonsCount = fs.existsSync(lessons) ? fs.readFileSync(lessons, "utf8").split("\n").filter((l) => l.trim()).length : 0;
  return {
    total: rows.length,
    byOutcome,
    byProvider,
    lessonsCount,
    lastRecordedAt: rows.length ? rows[rows.length - 1].timestamp ?? null : null,
  };
}
