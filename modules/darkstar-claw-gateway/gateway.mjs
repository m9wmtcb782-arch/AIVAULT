// Dark Star Claw Gateway — control plane and session router.
// Does not bind any port unless startHttpServer() is explicitly invoked.
import http from "node:http";
import { validateConfig, isLoopbackHost, checkSubagentDelegation, evaluateToolRequest } from "./config.mjs";
import { SessionStore } from "./session-store.mjs";
import { buildDailyBriefing, formatBriefingMarkdown } from "./briefing-builder.mjs";
import { createResourceGuard } from "./resource-guard.mjs";

const SAFE_PART = /^[A-Za-z0-9_.:@-]{1,128}$/;

export function sessionKey({ agentId, channel, senderId }) {
  for (const [k, v] of Object.entries({ agentId, channel, senderId })) {
    if (typeof v !== "string" || !SAFE_PART.test(v)) throw new Error("INVALID_SESSION_PART:" + k);
  }
  return "agent:" + agentId + ":" + channel + ":" + senderId;
}

export class ClawGateway {
  constructor(input = {}) {
    const v = validateConfig(input);
    this.validation = v;
    this.config = v.config;
    this.running = false;
    this.sessions = new Map();
    this.sessionStore = new SessionStore({ dataDir: input.dataDir ?? null, maxEntries: input.maxEntries });
    this.resourceGuard = input.resourceGuard ?? createResourceGuard();
    this.server = null;
  }

  getDailyBriefing(input = {}) {
    const briefing = buildDailyBriefing({
      sessionStore: input.sessionStore ?? this.sessionStore,
      experienceStore: input.experienceStore ?? this.config?.dataDir ?? input.dataDir ?? null,
      cronStore: input.cronStore,
      drafts: input.drafts,
      capabilities: input.capabilities,
      env: input.env ?? process.env,
      now: input.now,
      hostHealth: input.hostHealth ?? this.resourceGuard.evaluate(),
    });
    return { ok: true, briefing, markdown: formatBriefingMarkdown(briefing) };
  }

  start() {
    if (!this.validation.ok) {
      const code = this.validation.errors.includes("NON_LOOPBACK_TOKEN_REQUIRED") ? "NON_LOOPBACK_TOKEN_REQUIRED" : "CONFIG_INVALID";
      this.running = false;
      return { ok: false, code, errors: this.validation.errors };
    }
    this.running = true;
    return { ok: true, host: this.config.gateway.host, loopback: isLoopbackHost(this.config.gateway.host) };
  }

  stop() {
    this.running = false;
    const srv = this.server;
    this.server = null;
    if (srv) srv.close();
    return { ok: true, running: false };
  }

  openSession({ agentId, channel, senderId }) {
    if (!this.running) return { ok: false, code: "GATEWAY_NOT_RUNNING" };
    if (!(this.config.agents.list ?? []).some((a) => a.id === agentId)) return { ok: false, code: "UNKNOWN_AGENT" };
    let key;
    try { key = sessionKey({ agentId, channel, senderId }); } catch { return { ok: false, code: "INVALID_SESSION_PART" }; }
    if (!this.sessions.has(key)) this.sessions.set(key, { key, agentId, channel, senderId, createdAt: new Date().toISOString(), messages: [] });
    return { ok: true, session: this.sessions.get(key) };
  }

  delegate(fromAgentId, toAgentId) {
    return checkSubagentDelegation(this.config, fromAgentId, toAgentId);
  }

  requestTool(request, approval = null) {
    return evaluateToolRequest(this.config, request, approval);
  }

  /** Optional local HTTP helper. Refuses non-loopback unless token configured (already validated). */
  startHttpServer({ port = 0 } = {}) {
    const started = this.running ? { ok: true } : this.start();
    if (!started.ok) return Promise.resolve(started);
    const token = this.config.auth?.token ?? "";
    this.server = http.createServer((req, res) => {
      if (!isLoopbackHost(this.config.gateway.host)) {
        const h = String(req.headers.authorization ?? "");
        if (h !== "Bearer " + token) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, code: "UNAUTHORIZED" }));
          return;
        }
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, service: "darkstar-claw-gateway", running: this.running }));
    });
    return new Promise((resolve) => {
      this.server.listen(port, this.config.gateway.host, () => {
        const addr = this.server.address();
        resolve({ ok: true, port: typeof addr === "object" && addr ? addr.port : port, host: this.config.gateway.host });
      });
    });
  }
}
