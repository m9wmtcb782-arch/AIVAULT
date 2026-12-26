// Persistent conversation sessions. Secrets are redacted before any write.
import fs from "node:fs";
import path from "node:path";
import { redactExperience } from "./memory/experience-store.mjs";

const SESSION_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const PASS_ASSIGN = /\b(pass)\s*[=:]\s*\S+/gi;

export class SessionError extends Error {
  constructor(code = "INVALID_SESSION_ID") {
    super(code);
    this.name = "SessionError";
    this.code = code;
    this.status = 400;
  }
}

export function normalizeSessionId(sessionId, { defaultIfEmpty = false } = {}) {
  if (sessionId == null || sessionId === "") {
    if (defaultIfEmpty) return "default";
    throw new SessionError("INVALID_SESSION_ID");
  }
  if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId)) throw new SessionError("INVALID_SESSION_ID");
  return sessionId;
}

function redactSession(value) {
  const base = redactExperience(value);
  if (typeof base === "string") return base.replace(PASS_ASSIGN, "[REDACTED]");
  if (Array.isArray(base)) return base.map(redactSession);
  if (base && typeof base === "object") {
    const out = {};
    for (const [k, v] of Object.entries(base)) out[k] = redactSession(v);
    return out;
  }
  return base;
}

function summarizeToolCalls(toolCalls) {
  if (!Array.isArray(toolCalls)) return [];
  return toolCalls.slice(0, 20).map((item) => {
    if (typeof item === "string") return redactSession(item).slice(0, 120);
    if (item && typeof item === "object") {
      const tool = redactSession(String(item.tool ?? item.name ?? "tool")).slice(0, 80);
      const outcome = redactSession(String(item.outcome ?? item.status ?? item.code ?? "")).slice(0, 80);
      return outcome ? tool + ":" + outcome : tool;
    }
    return "tool";
  });
}

export class SessionStore {
  constructor({ dataDir = null, maxEntries = 500 } = {}) {
    this.dataDir = dataDir ? path.resolve(dataDir) : null;
    this.maxEntries = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : 500;
    this.memory = new Map();
    this.sessionsDir = this.dataDir ? path.join(this.dataDir, "sessions") : null;
  }

  fileFor(sessionId) {
    const id = normalizeSessionId(sessionId);
    if (!this.sessionsDir) return null;
    const resolved = path.resolve(this.sessionsDir, id + ".jsonl");
    const root = path.resolve(this.sessionsDir);
    if (resolved !== path.join(root, id + ".jsonl") || !resolved.startsWith(root + path.sep)) {
      throw new SessionError("INVALID_SESSION_ID");
    }
    return resolved;
  }

  readEntries(sessionId) {
    const id = normalizeSessionId(sessionId);
    if (!this.sessionsDir) return this.memory.has(id) ? this.memory.get(id).slice() : null;
    const file = this.fileFor(id);
    if (!fs.existsSync(file)) return null;
    const lines = fs.readFileSync(file, "utf8").split("\n").filter((line) => line.trim());
    const entries = [];
    for (const line of lines) {
      try { entries.push(JSON.parse(line)); } catch { /* skip corrupt line */ }
    }
    return entries;
  }

  writeEntries(sessionId, entries) {
    const id = normalizeSessionId(sessionId);
    const trimmed = entries.slice(-this.maxEntries);
    if (!this.sessionsDir) {
      this.memory.set(id, trimmed);
      return trimmed;
    }
    fs.mkdirSync(this.sessionsDir, { recursive: true });
    const file = this.fileFor(id);
    const tmp = file + "." + process.pid + ".tmp";
    const body = trimmed.map((entry) => JSON.stringify(entry)).join("\n") + (trimmed.length ? "\n" : "");
    fs.writeFileSync(tmp, body, "utf8");
    fs.renameSync(tmp, file);
    return trimmed;
  }

  append(sessionId, entry = {}) {
    const id = normalizeSessionId(sessionId, { defaultIfEmpty: true });
    const record = redactSession({
      ts: typeof entry.ts === "string" && entry.ts ? entry.ts : new Date().toISOString(),
      role: String(entry.role ?? "user"),
      content: String(entry.content ?? ""),
      model_used: entry.model_used == null ? "" : String(entry.model_used),
      tool_calls: summarizeToolCalls(entry.tool_calls),
    });
    const current = this.readEntries(id) ?? [];
    current.push(record);
    this.writeEntries(id, current);
    return record;
  }

  list() {
    const rows = [];
    if (!this.sessionsDir) {
      for (const [session_id, entries] of this.memory.entries()) {
        rows.push({
          session_id,
          count: entries.length,
          last_active_at: entries.length ? entries[entries.length - 1].ts : "",
        });
      }
    } else if (fs.existsSync(this.sessionsDir)) {
      for (const name of fs.readdirSync(this.sessionsDir)) {
        if (!name.endsWith(".jsonl")) continue;
        const session_id = name.slice(0, -".jsonl".length);
        if (!SESSION_ID.test(session_id)) continue;
        const entries = this.readEntries(session_id) ?? [];
        rows.push({
          session_id,
          count: entries.length,
          last_active_at: entries.length ? entries[entries.length - 1].ts : "",
        });
      }
    }
    rows.sort((a, b) => String(b.last_active_at).localeCompare(String(a.last_active_at)));
    return rows;
  }

  get(sessionId, { limit = 50 } = {}) {
    const id = normalizeSessionId(sessionId, { defaultIfEmpty: true });
    const entries = this.readEntries(id);
    if (!entries) return null;
    const n = Number.isInteger(Number(limit)) && Number(limit) > 0 ? Math.min(Number(limit), this.maxEntries) : 50;
    return { session_id: id, total: entries.length, entries: entries.slice(-n) };
  }

  delete(sessionId) {
    const id = normalizeSessionId(sessionId);
    if (!this.sessionsDir) {
      if (!this.memory.has(id)) return false;
      this.memory.delete(id);
      return true;
    }
    const file = this.fileFor(id);
    if (!fs.existsSync(file)) return false;
    fs.unlinkSync(file);
    return true;
  }
}
