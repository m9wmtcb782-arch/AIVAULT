// Local Markdown / JSONL memory store. Offline only, zero Supabase dependency.
import fs from "node:fs";
import path from "node:path";

const AGENT_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const NOTE_NAME = /^[A-Za-z0-9_-]{1,64}\.md$/;

export class MemoryStore {
  constructor(rootDir) {
    if (typeof rootDir !== "string" || rootDir.length === 0) throw new Error("MEMORY_ROOT_REQUIRED");
    this.root = path.resolve(rootDir);
  }

  agentDir(agentId) {
    if (typeof agentId !== "string" || !AGENT_ID.test(agentId)) throw new Error("INVALID_AGENT_ID");
    return this.#inside(path.join(this.root, "agents", agentId));
  }

  #inside(p) {
    const resolved = path.resolve(p);
    if (resolved !== this.root && !resolved.startsWith(this.root + path.sep)) throw new Error("PATH_TRAVERSAL_BLOCKED");
    return resolved;
  }

  #notePath(agentId, name) {
    if (typeof name !== "string" || !NOTE_NAME.test(name) || name.includes("..")) throw new Error("PATH_TRAVERSAL_BLOCKED");
    return this.#inside(path.join(this.agentDir(agentId), name));
  }

  writeMemory(agentId, text) {
    const p = this.#notePath(agentId, "MEMORY.md");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(text), "utf8");
    return p;
  }

  readMemory(agentId) {
    const p = this.#notePath(agentId, "MEMORY.md");
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
  }

  writeDailyNote(agentId, date, text) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error("INVALID_DATE");
    const p = this.#notePath(agentId, date + ".md");
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, String(text), "utf8");
    return p;
  }

  readDailyNote(agentId, date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) throw new Error("INVALID_DATE");
    const p = this.#notePath(agentId, date + ".md");
    return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "";
  }

  #sessionPath(agentId, sessionId) {
    if (typeof sessionId !== "string" || !SESSION_ID.test(sessionId) || sessionId.includes("..")) throw new Error("PATH_TRAVERSAL_BLOCKED");
    return this.#inside(path.join(this.agentDir(agentId), "sessions", sessionId + ".jsonl"));
  }

  appendSession(agentId, sessionId, record) {
    const p = this.#sessionPath(agentId, sessionId);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.appendFileSync(p, JSON.stringify({ at: new Date().toISOString(), ...record }) + "\n", "utf8");
    return p;
  }

  readSession(agentId, sessionId) {
    const p = this.#sessionPath(agentId, sessionId);
    if (!fs.existsSync(p)) return [];
    return fs.readFileSync(p, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  }

  /** Resolve an arbitrary relative path inside the agent directory, rejecting traversal. */
  resolveAgentPath(agentId, relative) {
    const rel = String(relative ?? "");
    if (path.isAbsolute(rel) || rel.split(/[\\/]/).includes("..")) throw new Error("PATH_TRAVERSAL_BLOCKED");
    return this.#inside(path.join(this.agentDir(agentId), rel));
  }
}
