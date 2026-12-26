// Dark Star Claw Gateway — declarative config schema, validation, and tool execution gate.
// Pure Node.js ESM, zero third-party dependencies.

export const LOOPBACK_HOSTS = Object.freeze(["127.0.0.1", "::1", "localhost"]);

export const DEFAULT_CONFIG = Object.freeze({
  gateway: { host: "127.0.0.1", port: 18789 },
  auth: { token: "" },
  agents: {
    list: [
      { id: "darkstar", name: "暗星", default: true, workspace: "personas/darkstar", subagents: { allowAgents: [] } },
    ],
  },
  sandbox: { enabled: true, workspaceRoot: "workspace", allowExternalWrite: false },
  tools: { exec: { mode: "ask" } },
  models: {
    ollama: { enabled: true, threads: 2, model: "qwen3:4b" },
    computeMesh: { enabled: true },
    groq: { enabled: false, freeTier: true },
    gemini: { enabled: false, freeTier: true },
  },
  channels: {
    "web-local": { enabled: true, allowFrom: [] },
    telegram: { enabled: false, allowFrom: [], tokenSecretName: "TELEGRAM_BOT_TOKEN" },
    discord: { enabled: false, allowFrom: [], tokenSecretName: "DISCORD_BOT_TOKEN" },
    line: { enabled: false, allowFrom: [], tokenSecretName: "LINE_CHANNEL_ACCESS_TOKEN" },
  },
  zeroSpend: true,
});

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function merge(base, over) {
  if (!isPlainObject(over)) return over === undefined ? structuredClone(base) : over;
  const out = structuredClone(base ?? {});
  for (const [k, v] of Object.entries(over)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? merge(out[k], v) : structuredClone(v);
  }
  return out;
}

export function normalizeConfig(input = {}) {
  const cfg = merge(DEFAULT_CONFIG, input ?? {});
  if (input && typeof input.authToken === "string" && !input.auth?.token) cfg.auth.token = input.authToken;
  return cfg;
}

export function isLoopbackHost(host) {
  return LOOPBACK_HOSTS.includes(String(host ?? "").toLowerCase());
}

export function validateConfig(input = {}) {
  const errors = [];
  const cfg = normalizeConfig(input);
  if (!isPlainObject(cfg.gateway) || typeof cfg.gateway.host !== "string") errors.push("gateway.host must be a string");
  if (!Array.isArray(cfg.agents?.list) || cfg.agents.list.length === 0) errors.push("agents.list must be a non-empty array");
  const ids = new Set();
  for (const a of cfg.agents?.list ?? []) {
    if (!a || typeof a.id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(a.id)) errors.push("agent id invalid");
    else if (ids.has(a.id)) errors.push("duplicate agent id: " + a.id);
    else ids.add(a.id);
    if (a?.subagents && !Array.isArray(a.subagents.allowAgents)) errors.push("subagents.allowAgents must be an array for " + a?.id);
  }
  for (const a of cfg.agents?.list ?? []) {
    for (const s of a?.subagents?.allowAgents ?? []) if (!ids.has(s)) errors.push("allowAgents references unknown agent: " + s);
  }
  if (!["ask", "allow", "deny"].includes(cfg.tools?.exec?.mode)) errors.push("tools.exec.mode must be ask, allow, or deny");
  if (cfg.sandbox?.enabled !== true) errors.push("sandbox.enabled must be true (fail-closed workspace confinement)");
  if (cfg.zeroSpend !== true) errors.push("zeroSpend must remain true");
  const token = typeof cfg.auth?.token === "string" ? cfg.auth.token : "";
  if (!isLoopbackHost(cfg.gateway?.host) && token.trim() === "") {
    errors.push("NON_LOOPBACK_TOKEN_REQUIRED");
  }
  return { ok: errors.length === 0, errors, config: cfg };
}

const EXEC_KINDS = new Set(["exec", "shell", "command", "external-write", "external_write"]);

/**
 * Tool execution gate. Default mode "ask": exec/shell/external-write are blocked
 * with an approval-required result unless an explicit approval decision is supplied.
 * Even when allowed, writes outside the sandbox workspace are refused.
 */
export function evaluateToolRequest(cfg, request = {}, approval = null) {
  const mode = cfg?.tools?.exec?.mode ?? "ask";
  const kind = String(request.kind ?? request.tool ?? "").toLowerCase();
  const risky = EXEC_KINDS.has(kind) || request.writesOutsideWorkspace === true;
  if (!risky) return { allowed: true, status: "ALLOWED", kind };
  if (mode === "deny") return { allowed: false, status: "BLOCKED", code: "EXEC_DENIED_BY_POLICY", kind, approval_required: false };
  const approved = approval && approval.approved === true && typeof approval.decisionId === "string" && approval.decisionId.length >= 8;
  if (mode === "ask" && !approved) {
    return { allowed: false, status: "APPROVAL_REQUIRED", code: "EXEC_APPROVAL_REQUIRED", kind, approval_required: true };
  }
  if (mode === "allow" && !approved) {
    return { allowed: false, status: "APPROVAL_REQUIRED", code: "EXEC_APPROVAL_REQUIRED", kind, approval_required: true };
  }
  if (request.writesOutsideWorkspace === true && cfg?.sandbox?.allowExternalWrite !== true) {
    return { allowed: false, status: "BLOCKED", code: "SANDBOX_EXTERNAL_WRITE_BLOCKED", kind, approval_required: false };
  }
  return { allowed: true, status: "ALLOWED_WITH_APPROVAL", kind, decisionId: approval.decisionId };
}

export function checkSubagentDelegation(cfg, fromAgentId, toAgentId) {
  const from = (cfg?.agents?.list ?? []).find((a) => a.id === fromAgentId);
  if (!from) return { allowed: false, code: "UNKNOWN_AGENT" };
  const target = (cfg?.agents?.list ?? []).find((a) => a.id === toAgentId);
  if (!target) return { allowed: false, code: "UNKNOWN_SUBAGENT" };
  const allow = from.subagents?.allowAgents ?? [];
  if (!allow.includes(toAgentId)) return { allowed: false, code: "SUBAGENT_NOT_ALLOWED" };
  return { allowed: true, code: "SUBAGENT_ALLOWED" };
}
