// TASK-487-A — Compute Mesh admission control (pure, storage-agnostic core).
//
// Aligns with PR #487 Phase 1A contract:
//   - §3.1/§3.2 node credential: Authorization: Bearer <node-credential>, only SHA-256 hash stored,
//     node identity resolved from the credential record; body node id is a consistency check only.
//   - §3.3 assignment binding: server-issued lease generation + expiry for every task type.
//   - §24 additive private tables (aivault_compute_private.*), no change to compute_mesh_* tables.
//   - §54 node identity lifecycle; §55/§56 stale READY rows are not liveness.
//   - Fix plan defect A: capability classifier never reads its own previous output.
//
// Runtime: plain ESM, Web Crypto only (works in Node >= 20 and Deno). No secrets are embedded.
// This module performs NO I/O and issues NO SQL. It never deletes records: every transition is a
// status change on a copy, and historical rows are preserved.

export const ADMISSION_VERSION = "task-487a-admission-v1";

export const NODE_STATES = Object.freeze({
  ONLINE_VERIFIED: "ONLINE_VERIFIED",
  STALE_EXPIRED: "STALE_EXPIRED",
  UNVERIFIABLE: "UNVERIFIABLE",
});

export const DEFAULT_POLICY = Object.freeze({
  heartbeatTtlMs: 120_000,          // Coordinator mesh.status already uses a 2-minute window.
  clockSkewMs: 30_000,             // future-dated timestamps beyond this are rejected.
  replayWindowMs: 300_000,         // request timestamp must be within +/- 5 minutes.
  leaseTtlMs: 180_000,             // matches existing tensor lease of 180 s.
  capabilityEvidenceTtlMs: 86_400_000,
  nonceRetentionMs: 600_000,
});

export const NODE_SCOPES = Object.freeze([
  "node.heartbeat", "node.capability", "task.request", "task.progress", "task.result", "task.failure",
]);

const NODE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const NONCE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;
const CREDENTIAL_RE = /^[A-Za-z0-9_-]{32,256}$/;

const enc = new TextEncoder();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(String(text)));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time comparison of two hex digests (length is fixed and public).
export function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function randomToken(bytes = 32) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let s = "";
  for (const b of buf) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toMs(value) {
  if (value == null || value === "") return NaN;
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") {
    // Only accept ISO-like timestamps; reject bare numbers in strings such as "12345".
    if (!/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value)) return NaN;
    return Date.parse(value);
  }
  return NaN;
}

function iso(ms) { return new Date(ms).toISOString(); }

function reject(status, code, extra = {}) {
  return { ok: false, status, code, ...extra };
}

export function parseBearerCredential(authorization) {
  if (typeof authorization !== "string") return null;
  const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization.trim());
  if (!m || !CREDENTIAL_RE.test(m[1])) return null;
  return m[1];
}

export function claimedNodeIds(body) {
  const out = [];
  if (!body || typeof body !== "object") return out;
  const nested = body.node && typeof body.node === "object" ? body.node : null;
  for (const src of [body, nested]) {
    if (!src) continue;
    for (const key of ["nodeId", "node_id", "id"]) {
      if (src === nested && key === "id" && src.id == null) continue;
      if (src[key] != null && src[key] !== "") out.push({ key: src === nested ? `node.${key}` : key, value: String(src[key]) });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Capability evidence and platform classification (fix-plan defect A)
// ---------------------------------------------------------------------------

export function classifyPlatformFamily(raw = {}) {
  // Raw, explicitly selected fields only. The previous normalized output
  // (capability.aivault_compute_capability) is deliberately never consulted.
  const parts = [raw.platform, raw.user_agent, raw.os]
    .filter((v) => typeof v === "string" && v.length > 0)
    .join(" ")
    .toLowerCase();
  if (!parts) return "unknown";
  if (/iphone|ipad|ipod|\bios\b|cpu iphone os|cpu os/.test(parts)) return "apple_mobile";
  if (/android/.test(parts)) return "android";
  if (/mac os x|macos|macintosh/.test(parts)) return "apple_desktop";
  if (/linux|x11|xiaomi/.test(parts)) return "linux";
  if (/windows|win32|win64/.test(parts)) return "windows";
  return "unknown";
}

const EVIDENCE_PROVENANCE = new Set(["server_challenge_probe", "runtime_benchmark"]);

export function verifyCapabilityEvidence(evidence, { nodeId, nowMs, policy = DEFAULT_POLICY, storedProbeDigests = null } = {}) {
  const reasons = [];
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    return { verified: false, highSpecEligible: false, reasons: ["CAPABILITY_EVIDENCE_MISSING"] };
  }
  if (evidence.evidence_version !== "capability-evidence-v1") reasons.push("CAPABILITY_EVIDENCE_VERSION_UNSUPPORTED");
  if (evidence.node_id !== nodeId) reasons.push("CAPABILITY_EVIDENCE_NODE_MISMATCH");
  if (!EVIDENCE_PROVENANCE.has(evidence.provenance)) reasons.push("CAPABILITY_EVIDENCE_SELF_DECLARED");
  const observed = toMs(evidence.observed_at);
  if (!Number.isFinite(observed)) reasons.push("CAPABILITY_EVIDENCE_TIMESTAMP_INVALID");
  else if (observed > nowMs + policy.clockSkewMs) reasons.push("CAPABILITY_EVIDENCE_FROM_FUTURE");
  else if (nowMs - observed > policy.capabilityEvidenceTtlMs) reasons.push("CAPABILITY_EVIDENCE_EXPIRED");
  if (typeof evidence.probe_digest !== "string" || !SHA256_HEX_RE.test(evidence.probe_digest)) reasons.push("CAPABILITY_PROBE_DIGEST_INVALID");
  else if (storedProbeDigests && !storedProbeDigests.has(evidence.probe_digest)) reasons.push("CAPABILITY_PROBE_DIGEST_UNKNOWN");

  const mem = evidence.memory;
  const memOk = mem && typeof mem === "object" && Number.isFinite(mem.ram_gb) && mem.ram_gb > 0 && EVIDENCE_PROVENANCE.has(mem.provenance);
  if (!memOk) reasons.push("MEMORY_EVIDENCE_MISSING");

  const rt = evidence.runtime;
  const rtOk = rt && typeof rt === "object" && typeof rt.name === "string" && rt.name.length > 0 && rt.available === true && EVIDENCE_PROVENANCE.has(rt.provenance);
  if (!rtOk) reasons.push("RUNTIME_EVIDENCE_MISSING");

  const verified = reasons.length === 0;
  const gpu = evidence.gpu;
  const gpuVerified = verified && gpu && typeof gpu === "object" && gpu.present === true
    && EVIDENCE_PROVENANCE.has(gpu.provenance)
    && typeof gpu.probe_digest === "string" && SHA256_HEX_RE.test(gpu.probe_digest)
    && Number.isFinite(gpu.vram_gb) && gpu.vram_gb > 0;
  return {
    verified,
    highSpecEligible: Boolean(gpuVerified),
    ramGb: memOk ? mem.ram_gb : null,
    vramGb: gpuVerified ? gpu.vram_gb : null,
    runtime: rtOk ? rt.name : null,
    reasons,
  };
}

// ---------------------------------------------------------------------------
// Three-state node classification
// ---------------------------------------------------------------------------

export function classifyNode(node, ctx) {
  const policy = ctx.policy || DEFAULT_POLICY;
  const nowMs = ctx.nowMs;
  const unverifiable = [];
  const stale = [];

  const cred = ctx.credential || null;
  if (!cred) unverifiable.push("CREDENTIAL_MISSING");
  else {
    if (cred.node_id !== node.node_id) unverifiable.push("CREDENTIAL_NODE_MISMATCH");
    if (cred.status === "REVOKED" || cred.revoked_at) unverifiable.push("CREDENTIAL_REVOKED");
    else if (cred.status !== "ACTIVE") unverifiable.push("CREDENTIAL_NOT_ACTIVE");
    const exp = toMs(cred.expires_at);
    if (cred.expires_at != null && (!Number.isFinite(exp) || exp <= nowMs)) unverifiable.push("CREDENTIAL_EXPIRED");
  }
  if (ctx.registration && ctx.registration.enrollment_state && ctx.registration.enrollment_state !== "APPROVED") {
    unverifiable.push("NODE_NOT_APPROVED");
  }

  const cap = verifyCapabilityEvidence(ctx.capabilityEvidence, {
    nodeId: node.node_id, nowMs, policy, storedProbeDigests: ctx.storedProbeDigests || null,
  });
  if (!cap.verified) unverifiable.push(...cap.reasons);

  // Liveness comes only from the server-recorded authenticated heartbeat.
  const hb = ctx.registration ? ctx.registration.last_authenticated_heartbeat_at : node.last_authenticated_heartbeat_at;
  const hbMs = toMs(hb);
  if (hb == null) stale.push("HEARTBEAT_MISSING");
  else if (!Number.isFinite(hbMs)) stale.push("HEARTBEAT_MALFORMED");
  else if (hbMs > nowMs + policy.clockSkewMs) stale.push("HEARTBEAT_FROM_FUTURE");
  else if (nowMs - hbMs > policy.heartbeatTtlMs) stale.push("HEARTBEAT_TTL_EXPIRED");

  if (ctx.activeLeaseExpired === true) stale.push("LEASE_EXPIRED");

  const status = String(node.status || "").toUpperCase();
  const paused = ["PAUSED", "STOPPED", "OFFLINE", "ERROR"].includes(status);

  let state;
  if (unverifiable.length) state = NODE_STATES.UNVERIFIABLE;
  else if (stale.length) state = NODE_STATES.STALE_EXPIRED;
  else state = NODE_STATES.ONLINE_VERIFIED;

  return {
    node_id: node.node_id,
    state,
    schedulable: state === NODE_STATES.ONLINE_VERIFIED && !paused,
    reasons: [...unverifiable, ...stale, ...(paused ? ["NODE_PAUSED_OR_UNAVAILABLE"] : [])],
    // Informational only: the stored DB status is never liveness evidence.
    db_status_ignored_for_liveness: node.status ?? null,
    db_ready_but_not_live: status === "READY" && state !== NODE_STATES.ONLINE_VERIFIED,
    capability: cap,
    platform_family: classifyPlatformFamily({ platform: node.platform }),
  };
}

export function isHighSpecProfile(profile = {}) {
  return profile.high_spec === true || profile.requires_gpu === true || Number(profile.min_vram_gb) > 0
    || ["llm", "audio", "video", "model-inference"].includes(String(profile.workload || "").toLowerCase());
}

export function evaluateTaskEligibility(classification, profile = {}) {
  const reasons = [];
  if (!classification.schedulable) reasons.push(...(classification.reasons.length ? classification.reasons : [classification.state]));
  const cap = classification.capability;
  const minMem = Number(profile.min_memory_gb);
  if (Number.isFinite(minMem) && minMem > 0) {
    if (!Number.isFinite(cap.ramGb)) reasons.push("MEMORY_UNKNOWN");
    else if (cap.ramGb < minMem) reasons.push("MEMORY_INSUFFICIENT");
  }
  if (isHighSpecProfile(profile)) {
    if (!cap.highSpecEligible) reasons.push("HIGH_SPEC_GPU_EVIDENCE_UNVERIFIED");
    const minVram = Number(profile.min_vram_gb);
    if (Number.isFinite(minVram) && minVram > 0 && !(Number.isFinite(cap.vramGb) && cap.vramGb >= minVram)) reasons.push("VRAM_INSUFFICIENT_OR_UNKNOWN");
    if (profile.required_runtime && cap.runtime !== profile.required_runtime) reasons.push("RUNTIME_MISMATCH");
  }
  return { eligible: reasons.length === 0, reasons: [...new Set(reasons)] };
}

// Hard eligibility first, scoring only afterwards. Never returns ineligible nodes.
export function selectSchedulableNodes(entries, profile = {}, ctxBase = {}) {
  const eligible = [];
  const rejected = [];
  for (const entry of entries) {
    const c = classifyNode(entry.node, { ...ctxBase, ...entry });
    const e = evaluateTaskEligibility(c, profile);
    if (e.eligible) eligible.push({ node_id: entry.node.node_id, state: c.state, score: Number(entry.score) || 0 });
    else rejected.push({ node_id: entry.node.node_id, state: c.state, reasons: e.reasons });
  }
  eligible.sort((a, b) => b.score - a.score);
  return { eligible, rejected, no_capacity: eligible.length === 0 };
}

// ---------------------------------------------------------------------------
// Credential lifecycle (pure transitions on copies)
// ---------------------------------------------------------------------------

export async function issueNodeCredential({ nodeId, deviceFingerprint, approvedBy, scopes = NODE_SCOPES, nowMs, expiresAt = null, version = 1, existingBindings = [] }) {
  if (!NODE_ID_RE.test(String(nodeId || ""))) return reject(400, "INVALID_NODE_ID");
  if (!approvedBy) return reject(403, "ENROLLMENT_APPROVAL_REQUIRED");
  if (typeof deviceFingerprint !== "string" || deviceFingerprint.length < 8) return reject(400, "DEVICE_FINGERPRINT_REQUIRED");
  const fpHash = await sha256Hex(deviceFingerprint);
  for (const b of existingBindings) {
    if (b.node_id === nodeId && b.device_fingerprint_hash !== fpHash) return reject(409, "DEVICE_IDENTITY_POLLUTION", { reason: "NODE_ID_BOUND_TO_DIFFERENT_DEVICE" });
    if (b.device_fingerprint_hash === fpHash && b.node_id !== nodeId) return reject(409, "DEVICE_IDENTITY_POLLUTION", { reason: "DEVICE_ALREADY_BOUND_TO_OTHER_NODE" });
  }
  const badScope = scopes.filter((s) => !NODE_SCOPES.includes(s));
  if (badScope.length) return reject(400, "SCOPE_NOT_ALLOWED");
  const credential = randomToken(32);
  const record = {
    id: crypto.randomUUID(),
    node_id: nodeId,
    credential_hash: await sha256Hex(credential),
    credential_version: version,
    status: "ACTIVE",
    scopes: [...scopes],
    approved_by: approvedBy,
    created_at: iso(nowMs),
    expires_at: expiresAt,
    revoked_at: null,
    last_used_at: null,
  };
  const binding = {
    node_id: nodeId,
    device_fingerprint_hash: fpHash,
    enrollment_state: "APPROVED",
    approved_by: approvedBy,
    bound_at: iso(nowMs),
    last_authenticated_heartbeat_at: null,
  };
  // The plaintext credential is returned exactly once to the caller and never stored.
  return { ok: true, credential, record, binding };
}

export function revokeCredential(record, nowMs, reason = "REVOKED_BY_OPERATOR") {
  return { ...record, status: "REVOKED", revoked_at: iso(nowMs), revoke_reason: reason };
}

// ---------------------------------------------------------------------------
// Request authentication: credential -> node, identity pollution, revocation, replay
// ---------------------------------------------------------------------------

export async function authenticateNodeRequest({ headers = {}, body = {}, operation, store, nowMs, policy = DEFAULT_POLICY }) {
  const getHeader = (name) => {
    if (typeof headers.get === "function") return headers.get(name);
    const k = Object.keys(headers).find((h) => h.toLowerCase() === name.toLowerCase());
    return k ? headers[k] : null;
  };
  const presented = parseBearerCredential(getHeader("authorization"));
  if (!presented) return reject(401, "NODE_CREDENTIAL_REQUIRED");
  const presentedHash = await sha256Hex(presented);

  // Look up by hash, then confirm with a constant-time compare.
  const candidates = await store.findCredentialsByHash(presentedHash);
  let credential = null;
  for (const c of candidates) {
    if (timingSafeEqualHex(String(c.credential_hash).toLowerCase(), presentedHash)) credential = c;
  }
  if (!credential) return reject(401, "NODE_CREDENTIAL_INVALID");

  const nodeId = credential.node_id;

  // Device identity pollution: any body-supplied node id must equal the credential-bound node.
  for (const claim of claimedNodeIds(body)) {
    if (claim.value !== nodeId) {
      return reject(403, "DEVICE_IDENTITY_POLLUTION", { reason: "BODY_NODE_ID_DIFFERS_FROM_CREDENTIAL_NODE", field: claim.key, authenticated_node_id: nodeId });
    }
  }
  const binding = await store.getBinding(nodeId);
  if (!binding || binding.enrollment_state !== "APPROVED") return reject(403, "NODE_NOT_APPROVED", { authenticated_node_id: nodeId });
  const fpClaim = body.device_fingerprint ?? (body.node && typeof body.node === "object" ? body.node.device_fingerprint : undefined);
  if (fpClaim != null && fpClaim !== "") {
    const fpHash = await sha256Hex(String(fpClaim));
    if (!timingSafeEqualHex(fpHash, binding.device_fingerprint_hash)) {
      return reject(409, "DEVICE_IDENTITY_POLLUTION", { reason: "DEVICE_FINGERPRINT_MISMATCH", authenticated_node_id: nodeId });
    }
  }

  if (credential.status === "REVOKED" || credential.revoked_at) return reject(403, "NODE_CREDENTIAL_REVOKED", { authenticated_node_id: nodeId });
  if (credential.status !== "ACTIVE") return reject(403, "NODE_CREDENTIAL_NOT_ACTIVE", { authenticated_node_id: nodeId });
  const exp = toMs(credential.expires_at);
  if (credential.expires_at != null && (!Number.isFinite(exp) || exp <= nowMs)) return reject(401, "NODE_CREDENTIAL_EXPIRED", { authenticated_node_id: nodeId });
  if (operation && !(credential.scopes || []).includes(operation)) return reject(403, "NODE_SCOPE_FORBIDDEN", { authenticated_node_id: nodeId });

  // Replay protection: bounded timestamp window + single-use nonce per node.
  const tsRaw = getHeader("x-aivault-node-timestamp") ?? body.request_timestamp;
  const nonce = getHeader("x-aivault-node-nonce") ?? body.request_nonce;
  const ts = typeof tsRaw === "string" && /^\d{10,16}$/.test(tsRaw) ? Number(tsRaw) : toMs(tsRaw);
  if (!Number.isFinite(ts)) return reject(400, "TIMESTAMP_REQUIRED", { authenticated_node_id: nodeId });
  if (Math.abs(nowMs - ts) > policy.replayWindowMs) return reject(401, "TIMESTAMP_OUT_OF_WINDOW", { authenticated_node_id: nodeId });
  if (typeof nonce !== "string" || !NONCE_RE.test(nonce)) return reject(400, "NONCE_REQUIRED", { authenticated_node_id: nodeId });
  const fresh = await store.recordNonce(nodeId, nonce, nowMs, policy.nonceRetentionMs);
  if (!fresh) return reject(409, "REPLAY_DETECTED", { authenticated_node_id: nodeId });

  return { ok: true, status: 200, node_id: nodeId, credential_id: credential.id, credential_version: credential.credential_version, binding };
}

// ---------------------------------------------------------------------------
// Assignment leases (fencing, single active lease, reclaim without deletion)
// ---------------------------------------------------------------------------

export function leaseIsActive(lease, nowMs) {
  return Boolean(lease) && lease.status === "ACTIVE" && toMs(lease.lease_expires_at) > nowMs;
}

export function issueAssignmentLease({ taskId, nodeId, existingLeases = [], nowMs, policy = DEFAULT_POLICY }) {
  const forTask = existingLeases.filter((l) => l.task_id === taskId);
  if (forTask.some((l) => leaseIsActive(l, nowMs))) return reject(409, "LEASE_ALREADY_ACTIVE");
  const nodeActive = existingLeases.filter((l) => l.node_id === nodeId && leaseIsActive(l, nowMs));
  if (nodeActive.length) return reject(409, "NODE_HAS_ACTIVE_LEASE");
  const generation = forTask.reduce((m, l) => Math.max(m, Number(l.lease_generation) || 0), 0) + 1;
  const lease = {
    lease_id: crypto.randomUUID(),
    task_id: taskId,
    node_id: nodeId,
    lease_generation: generation,
    lease_issued_at: iso(nowMs),
    lease_expires_at: iso(nowMs + policy.leaseTtlMs),
    lease_attempt: forTask.length + 1,
    status: "ACTIVE",
  };
  return { ok: true, lease };
}

// Expired leases are marked EXPIRED on copies; nothing is removed from history.
export function reclaimExpiredLeases(leases, nowMs) {
  const reclaimed = [];
  const next = leases.map((l) => {
    if (l.status === "ACTIVE" && !(toMs(l.lease_expires_at) > nowMs)) {
      reclaimed.push(l.lease_id);
      return { ...l, status: "EXPIRED", expired_recorded_at: iso(nowMs) };
    }
    return { ...l };
  });
  return { leases: next, reclaimed, deleted: 0 };
}

export function verifyLeaseForMutation({ lease, taskLeases = [], nodeId, presentedGeneration, presentedLeaseId, taskStatus, nowMs }) {
  if (!lease) return reject(409, "ASSIGNMENT_LEASE_MISSING");
  if (lease.node_id !== nodeId) return reject(403, "ASSIGNMENT_NODE_MISMATCH");
  if (presentedLeaseId != null && presentedLeaseId !== lease.lease_id) return reject(409, "LEASE_ID_MISMATCH");
  if (presentedGeneration == null || Number(presentedGeneration) !== Number(lease.lease_generation)) return reject(409, "LEASE_GENERATION_STALE");
  const latest = taskLeases.filter((l) => l.task_id === lease.task_id).reduce((m, l) => Math.max(m, Number(l.lease_generation) || 0), Number(lease.lease_generation) || 0);
  if (Number(lease.lease_generation) < latest) return reject(409, "LEASE_GENERATION_FENCED");
  if (lease.status !== "ACTIVE") return reject(409, "ASSIGNMENT_NOT_ACTIVE", { lease_status: lease.status });
  if (!(toMs(lease.lease_expires_at) > nowMs)) return reject(409, "LEASE_EXPIRED");
  if (["CANCELLED", "COMPLETED", "FAILED"].includes(String(taskStatus || "").toUpperCase())) return reject(409, "TASK_NOT_ACTIVE", { task_status: taskStatus });
  return { ok: true, status: 200 };
}

// Idempotent completion: a verified result is never overwritten by a later submission.
export function applyResult({ lease, resultDigest, nowMs }) {
  if (lease.status === "COMPLETED") {
    if (lease.result_digest === resultDigest) return { ok: true, idempotent: true, lease: { ...lease } };
    return reject(409, "RESULT_ALREADY_VERIFIED");
  }
  return { ok: true, idempotent: false, lease: { ...lease, status: "COMPLETED", result_digest: resultDigest, completed_at: iso(nowMs) } };
}
