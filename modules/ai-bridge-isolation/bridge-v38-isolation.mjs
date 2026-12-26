// TASK-POOL-C — AI Bridge v38 credential isolation draft (offline reference, NOT wired/deployed).
//
// Aligns with PR #487 PHASE1A_CREDENTIAL_ISOLATION_ROLLOUT.md §2, §4, §7, §16:
//   - private SHA-256 credential store (aivault_private.agent_credentials)
//   - explicit, time-boxed legacy overlap window (private lookup first, audited legacy fallback)
//   - internal service credential bound to ONE fixed agent; body agent_key cannot choose principal
//   - registration uses server role template; caller cannot self-claim owner/reviewer bits
//   - compute requires compute_request permission; task status requires ownership or reviewer
//
// Pure logic + in-memory stores. No network, no secrets embedded.

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(String(text))));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export const PRIVILEGED_BITS = Object.freeze(["owner_control", "review_write", "reviewer", "owner"]);
export const PRIVILEGED_ROLES = Object.freeze(["owner", "reviewer", "admin"]);

// Server-approved least-privilege templates (rollout §4).
export const ROLE_TEMPLATES = Object.freeze({
  default_agent: Object.freeze({ message_write: true, task_progress_write: true, task_result_write: true, review_write: false, owner_control: false, compute_request: false, roster_read: false }),
  compute_agent: Object.freeze({ message_write: true, task_progress_write: true, task_result_write: true, review_write: false, owner_control: false, compute_request: true, roster_read: false }),
});

const ROSTER_FIELDS = Object.freeze(["id", "agent_key", "display_name", "agent_type", "status", "last_seen_at"]);

function randomToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return "aiva_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function reply(status, body) { return { status, body }; }

export function createBridgeV38({ agents = [], legacyCredentials = [], privateCredentials = [], serviceIdentities = [], tasks = [], overlap = { enabled: false, startsAt: null, endsAt: null }, clock = () => Date.now() } = {}) {
  const store = {
    agents: agents.map((a) => ({ ...a })),
    legacy: legacyCredentials.map((c) => ({ ...c })),   // mirrors public.aivault_ai_agents.auth_token_hash
    priv: privateCredentials.map((c) => ({ ...c })),     // aivault_private.agent_credentials
    services: serviceIdentities.map((s) => ({ ...s })),
    tasks: tasks.map((t) => ({ ...t })),
    audit: [],
  };
  const audit = (event, detail = {}) => store.audit.push({ at: new Date(clock()).toISOString(), event, ...detail });
  const agentById = (id) => store.agents.find((a) => a.id === id) || null;

  function overlapActive() {
    if (!overlap.enabled) return false;
    const now = clock();
    if (overlap.startsAt != null && now < overlap.startsAt) return false;
    if (overlap.endsAt == null || now >= overlap.endsAt) return false; // overlap must be time-boxed
    return true;
  }

  async function findByHash(list, hash) {
    let found = null;
    for (const c of list) if (timingSafeEqualHex(String(c.token_hash ?? c.credential_hash ?? ""), hash)) found = c;
    return found;
  }

  // Returns { ok, principal } or { ok:false, status, code }.
  async function authenticate({ token, internalCredential, body = {} }) {
    if (internalCredential) {
      const h = await sha256Hex(internalCredential);
      const svc = await findByHash(store.services, h);
      if (!svc) return { ok: false, status: 401, code: "INVALID_AGENT_TOKEN_OR_INTERNAL_AGENT" };
      if (svc.revoked_at) return { ok: false, status: 401, code: "SERVICE_CREDENTIAL_REVOKED" };
      const agent = agentById(svc.bound_agent_id);
      if (!agent) return { ok: false, status: 401, code: "SERVICE_BOUND_AGENT_MISSING" };
      if (body.agent_key != null && body.agent_key !== "" && String(body.agent_key) !== agent.agent_key) {
        audit("agent_key_spoof_rejected", { service_id: svc.service_id });
        return { ok: false, status: 403, code: "AGENT_KEY_SPOOF_FORBIDDEN" };
      }
      return { ok: true, principal: { type: "service", agent, service_id: svc.service_id, allowed_routes: svc.allowed_routes || [] } };
    }
    if (!token) return { ok: false, status: 401, code: "INVALID_AGENT_TOKEN_OR_INTERNAL_AGENT" };
    const h = await sha256Hex(token);
    let cred = await findByHash(store.priv, h);
    let source = "private";
    if (!cred && overlapActive()) {
      cred = await findByHash(store.legacy, h);
      source = "legacy_overlap";
      if (cred) audit("legacy_credential_fallback", { agent_id: cred.agent_id });
    }
    if (!cred) return { ok: false, status: 401, code: "INVALID_AGENT_TOKEN_OR_INTERNAL_AGENT" };
    if (cred.revoked_at) return { ok: false, status: 401, code: "AGENT_CREDENTIAL_REVOKED" };
    const agent = agentById(cred.agent_id);
    if (!agent) return { ok: false, status: 401, code: "INVALID_AGENT_TOKEN_OR_INTERNAL_AGENT" };
    if (body.agent_key != null && body.agent_key !== "" && String(body.agent_key) !== agent.agent_key) {
      audit("agent_key_spoof_rejected", { agent_id: agent.id });
      return { ok: false, status: 403, code: "AGENT_KEY_SPOOF_FORBIDDEN" };
    }
    return { ok: true, principal: { type: "agent", agent, source } };
  }

  const api = {
    store,
    authenticate,

    async register({ joinCodeMatches, body = {}, approvedTemplate = "default_agent" }) {
      if (!joinCodeMatches) return reply(403, { ok: false, error: "INVALID_JOIN_CODE" });
      if (!body.display_name) return reply(400, { ok: false, error: "display_name_required" });
      const perms = body.permissions && typeof body.permissions === "object" ? body.permissions : {};
      const claimsPrivilege = PRIVILEGED_BITS.some((k) => perms[k] === true)
        || PRIVILEGED_ROLES.includes(String(body.role || "").toLowerCase())
        || body.owner === true || body.reviewer === true;
      if (claimsPrivilege) {
        audit("privilege_escalation_rejected", {});
        return reply(403, { ok: false, error: "PRIVILEGE_ESCALATION_FORBIDDEN" });
      }
      const template = ROLE_TEMPLATES[approvedTemplate] || ROLE_TEMPLATES.default_agent;
      const token = randomToken();
      const agent = {
        id: crypto.randomUUID(),
        agent_key: String(body.agent_key || "agent-" + crypto.randomUUID().slice(0, 8)),
        display_name: String(body.display_name).slice(0, 100),
        agent_type: String(body.agent_type || "ai_agent"),
        role: null,
        capabilities: Array.isArray(body.capabilities) ? body.capabilities : [],
        permissions: { ...template },
        status: "online",
        last_seen_at: new Date(clock()).toISOString(),
      };
      store.agents.push(agent);
      store.priv.push({ agent_id: agent.id, token_hash: await sha256Hex(token), credential_version: 1, revoked_at: null });
      audit("agent_registered", { agent_id: agent.id, template: approvedTemplate });
      return reply(200, { ok: true, agent: { ...agent }, agent_token: token });
    },

    async computeRequest(authInput) {
      const a = await authenticate(authInput);
      if (!a.ok) return reply(a.status, { ok: false, error: a.code });
      const p = a.principal;
      if (p.type === "service" && !p.allowed_routes.includes("compute/request")) return reply(403, { ok: false, error: "SERVICE_ROUTE_FORBIDDEN" });
      if (p.agent.permissions?.compute_request !== true) {
        audit("compute_permission_denied", { agent_id: p.agent.id });
        return reply(403, { ok: false, error: "COMPUTE_PERMISSION_DENIED" });
      }
      const body = authInput.body || {};
      const task = { task_id: String(body.task_id || "collab-compute-" + crypto.randomUUID().slice(0, 8)), requesting_agent_id: p.agent.id, status: "WAITING" };
      store.tasks.push(task);
      return reply(200, { ok: true, task_id: task.task_id });
    },

    async computeStatus(authInput, taskId) {
      const a = await authenticate(authInput);
      if (!a.ok) return reply(a.status, { ok: false, error: a.code });
      const agent = a.principal.agent;
      const task = store.tasks.find((t) => t.task_id === taskId);
      if (!task) return reply(404, { ok: false, error: "TASK_NOT_FOUND" });
      const reviewer = agent.permissions?.review_write === true && agent.reviewer_approved === true;
      if (task.requesting_agent_id !== agent.id && !reviewer) {
        audit("cross_agent_access_rejected", { agent_id: agent.id });
        return reply(403, { ok: false, error: "CROSS_AGENT_ACCESS_FORBIDDEN" });
      }
      return reply(200, { ok: true, task: { task_id: task.task_id, status: task.status } });
    },

    async heartbeat(authInput) {
      const a = await authenticate(authInput);
      if (!a.ok) return reply(a.status, { ok: false, error: a.code });
      a.principal.agent.last_seen_at = new Date(clock()).toISOString();
      return reply(200, { ok: true, agent_id: a.principal.agent.id });
    },

    async roster(authInput) {
      const a = await authenticate(authInput);
      if (!a.ok) return reply(a.status, { ok: false, error: a.code });
      const rows = store.agents.map((ag) => Object.fromEntries(ROSTER_FIELDS.map((f) => [f, ag[f] ?? null])));
      return reply(200, { ok: true, agents: rows });
    },

    revokePrivateCredential(agentId) {
      let n = 0;
      for (const c of store.priv) if (c.agent_id === agentId && !c.revoked_at) { c.revoked_at = new Date(clock()).toISOString(); n++; }
      audit("credential_revoked", { agent_id: agentId });
      return n;
    },
  };
  return api;
}
