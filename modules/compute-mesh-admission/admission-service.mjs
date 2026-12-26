// TASK-487-A — in-memory admission service used by offline tests and as the reference
// behaviour for a future Coordinator integration (NOT wired into any deployed function).
//
// History tables are append-only: nodes, credentials, bindings, assignments and leases are
// never removed. The only pruning is of expired replay nonces, which are transient
// anti-replay records, not node/task/assignment history.

import {
  DEFAULT_POLICY, NODE_STATES, authenticateNodeRequest, classifyNode, evaluateTaskEligibility,
  issueAssignmentLease, issueNodeCredential, reclaimExpiredLeases, revokeCredential, sha256Hex,
  verifyLeaseForMutation, applyResult, selectSchedulableNodes,
} from "./admission-core.mjs";

export function createMemoryStore() {
  const credentials = [];
  const bindings = new Map();
  const nodes = new Map();          // mirror of compute_mesh_nodes rows (history preserved)
  const assignments = [];           // mirror of compute_mesh_assignments rows (history preserved)
  const leases = [];                // private lease records (history preserved)
  const nonces = new Map();         // `${node}|${nonce}` -> recorded ms
  const evidence = new Map();       // node_id -> capability evidence
  const probeDigests = new Set();
  const audit = [];
  return {
    credentials, bindings, nodes, assignments, leases, nonces, evidence, probeDigests, audit,
    async findCredentialsByHash(hash) { return credentials.filter((c) => c.credential_hash === hash); },
    async getBinding(nodeId) { return bindings.get(nodeId) || null; },
    async recordNonce(nodeId, nonce, nowMs, retentionMs) {
      for (const [k, t] of nonces) if (nowMs - t > retentionMs) nonces.delete(k);
      const key = `${nodeId}|${nonce}`;
      if (nonces.has(key)) return false;
      nonces.set(key, nowMs);
      return true;
    },
    counts() {
      return { nodes: nodes.size, credentials: credentials.length, bindings: bindings.size, assignments: assignments.length, leases: leases.length };
    },
  };
}

function reply(status, body) { return { status, body }; }

export function createAdmissionService({ store = createMemoryStore(), policy = DEFAULT_POLICY, clock = () => Date.now() } = {}) {
  const svc = {
    store,
    policy,

    // Owner-approved enrollment. The operator identity must come from a trusted server-side
    // source (NOT VERIFIED which source; see PR #487 §3.1). Never inferred from the client.
    async enrollNode({ nodeId, deviceFingerprint, approvedBy, nodeRow = {}, expiresAt = null }) {
      const nowMs = clock();
      const existingBindings = [...store.bindings.values()];
      const issued = await issueNodeCredential({ nodeId, deviceFingerprint, approvedBy, nowMs, expiresAt, existingBindings });
      if (!issued.ok) {
        store.audit.push({ at: new Date(nowMs).toISOString(), event: "enroll_rejected", node_id: nodeId, code: issued.code });
        return reply(issued.status, { success: false, error: issued.code, reason: issued.reason });
      }
      store.credentials.push(issued.record);
      store.bindings.set(nodeId, issued.binding);
      if (!store.nodes.has(nodeId)) {
        // New registration row; status is a stored label only, never liveness.
        store.nodes.set(nodeId, { node_id: nodeId, status: "READY", available: true, last_seen: null, ...nodeRow, node_id: nodeId });
      }
      store.audit.push({ at: new Date(nowMs).toISOString(), event: "enrolled", node_id: nodeId });
      return reply(200, { success: true, node_id: nodeId, credential: issued.credential, credential_version: issued.record.credential_version });
    },

    async rotateCredential({ nodeId, approvedBy }) {
      const nowMs = clock();
      const binding = store.bindings.get(nodeId);
      if (!binding) return reply(404, { success: false, error: "NODE_NOT_ENROLLED" });
      if (!approvedBy) return reply(403, { success: false, error: "ENROLLMENT_APPROVAL_REQUIRED" });
      const versions = store.credentials.filter((c) => c.node_id === nodeId);
      const nextVersion = versions.reduce((m, c) => Math.max(m, c.credential_version), 0) + 1;
      // Rotation keeps the immutable device binding; only the credential version changes.
      const issued = await issueNodeCredential({ nodeId, deviceFingerprint: "rotation-binding-reuse", approvedBy, nowMs, version: nextVersion, existingBindings: [] });
      for (const c of versions) if (c.status === "ACTIVE") Object.assign(c, revokeCredential(c, nowMs, "ROTATED"));
      issued.record.credential_version = nextVersion;
      store.credentials.push(issued.record);
      return reply(200, { success: true, node_id: nodeId, credential: issued.credential, credential_version: nextVersion });
    },

    revokeNode({ nodeId, reason }) {
      const nowMs = clock();
      let n = 0;
      for (const c of store.credentials) if (c.node_id === nodeId && c.status === "ACTIVE") { Object.assign(c, revokeCredential(c, nowMs, reason)); n++; }
      // Leases of a revoked node are expired (status change), never deleted.
      for (const l of store.leases) if (l.node_id === nodeId && l.status === "ACTIVE") { l.status = "REVOKED"; l.expired_recorded_at = new Date(nowMs).toISOString(); }
      store.audit.push({ at: new Date(nowMs).toISOString(), event: "revoked", node_id: nodeId, credentials: n });
      return reply(200, { success: true, revoked_credentials: n });
    },

    // Server-side recording of verified capability evidence (e.g. challenge probe result).
    recordCapabilityEvidence(nodeId, evidence) {
      store.evidence.set(nodeId, evidence);
      if (evidence && typeof evidence.probe_digest === "string") store.probeDigests.add(evidence.probe_digest);
    },

    nodeContext(nodeId, nowMs) {
      const node = store.nodes.get(nodeId) || { node_id: nodeId };
      const creds = store.credentials.filter((c) => c.node_id === nodeId);
      const credential = creds.find((c) => c.status === "ACTIVE") || creds[creds.length - 1] || null;
      const activeLeaseExpired = store.leases.some((l) => l.node_id === nodeId && l.status === "ACTIVE" && Date.parse(l.lease_expires_at) <= nowMs);
      return {
        node, credential, registration: store.bindings.get(nodeId) || null,
        capabilityEvidence: store.evidence.get(nodeId) || null,
        storedProbeDigests: store.probeDigests, activeLeaseExpired, nowMs, policy,
      };
    },

    classify(nodeId) {
      const nowMs = clock();
      const ctx = svc.nodeContext(nodeId, nowMs);
      return classifyNode(ctx.node, ctx);
    },

    async auth(request, operation) {
      const nowMs = clock();
      const res = await authenticateNodeRequest({ ...request, operation, store, nowMs, policy });
      if (!res.ok) store.audit.push({ at: new Date(nowMs).toISOString(), event: "auth_rejected", operation, code: res.code });
      return res;
    },

    // node.register from a client can never create or overwrite a trusted node.
    async register(request) {
      const res = await svc.auth(request, null);
      if (!res.ok) return reply(res.status === 401 && res.code === "NODE_CREDENTIAL_REQUIRED" ? 403 : res.status, { success: false, error: res.code === "NODE_CREDENTIAL_REQUIRED" ? "ENROLLMENT_APPROVAL_REQUIRED" : res.code, reason: res.reason });
      return reply(403, { success: false, error: "REGISTRATION_IS_SERVER_MANAGED", node_id: res.node_id });
    },

    async heartbeat(request) {
      const res = await svc.auth(request, "node.heartbeat");
      if (!res.ok) return reply(res.status, { success: false, error: res.code, reason: res.reason });
      const nowMs = clock();
      const binding = store.bindings.get(res.node_id);
      binding.last_authenticated_heartbeat_at = new Date(nowMs).toISOString();
      const node = store.nodes.get(res.node_id);
      if (node) node.last_seen = binding.last_authenticated_heartbeat_at;
      const body = request.body || {};
      if (body.capability_evidence !== undefined) {
        // Anything a client submits is a self-declared claim: force client provenance so it can
        // never satisfy verification, and never overwrite server-recorded probe evidence.
        const ev = body.capability_evidence;
        const current = store.evidence.get(res.node_id);
        const currentTrusted = current && (current.provenance === "server_challenge_probe" || current.provenance === "runtime_benchmark");
        if (!currentTrusted && ev && typeof ev === "object") {
          store.evidence.set(res.node_id, { ...ev, node_id: ev.node_id ?? res.node_id, provenance: "client_reported" });
        }
      }
      return reply(200, { success: true, type: "node.heartbeat", nodeId: res.node_id, admission_state: svc.classify(res.node_id).state });
    },

    async requestTask(request, { tasks = [], profile = {} } = {}) {
      const res = await svc.auth(request, "task.request");
      if (!res.ok) return reply(res.status, { success: false, error: res.code, reason: res.reason });
      const nowMs = clock();
      const ctx = svc.nodeContext(res.node_id, nowMs);
      const c = classifyNode(ctx.node, ctx);
      const e = evaluateTaskEligibility(c, profile);
      if (!e.eligible) return reply(409, { success: false, error: "NODE_NOT_SCHEDULABLE", admission_state: c.state, reasons: e.reasons });
      const task = tasks.find((t) => t.status === "WAITING");
      if (!task) return reply(200, { success: false, error: "no available task" });
      const issued = issueAssignmentLease({ taskId: task.task_id, nodeId: res.node_id, existingLeases: store.leases, nowMs, policy });
      if (!issued.ok) return reply(issued.status, { success: false, error: issued.code });
      task.status = "QUEUED";
      store.leases.push(issued.lease);
      const assignment = { id: crypto.randomUUID(), task_id: task.task_id, node_id: res.node_id, status: "ASSIGNED", progress: 0, result: {}, lease_id: issued.lease.lease_id };
      store.assignments.push(assignment);
      return reply(200, {
        success: true, type: "task.assigned", task_id: task.task_id,
        assignment_id: assignment.id, lease_id: issued.lease.lease_id,
        lease_generation: issued.lease.lease_generation, lease_expires_at: issued.lease.lease_expires_at,
      });
    },

    async mutateAssignment(request, kind, { tasks = [] } = {}) {
      const op = kind === "progress" ? "task.progress" : kind === "failure" ? "task.failure" : "task.result";
      const res = await svc.auth(request, op);
      if (!res.ok) return reply(res.status, { success: false, error: res.code, reason: res.reason });
      const nowMs = clock();
      const body = request.body || {};
      const lease = store.leases.find((l) => l.lease_id === body.lease_id) || store.leases.find((l) => l.task_id === body.task_id && l.node_id === res.node_id && l.status === "ACTIVE");
      const task = tasks.find((t) => t.task_id === (lease ? lease.task_id : body.task_id));
      const v = verifyLeaseForMutation({
        lease, taskLeases: store.leases, nodeId: res.node_id,
        presentedGeneration: body.lease_generation, presentedLeaseId: body.lease_id,
        taskStatus: task ? task.status : undefined, nowMs,
      });
      const assignment = lease ? store.assignments.find((a) => a.lease_id === lease.lease_id) : null;
      if (!v.ok) {
        if (kind !== "progress" && lease && lease.status === "COMPLETED" && lease.node_id === res.node_id && Number(body.lease_generation) === Number(lease.lease_generation)) {
          const digest = await sha256Hex(JSON.stringify(body.result ?? {}));
          const again = applyResult({ lease, resultDigest: digest, nowMs });
          if (again.ok && again.idempotent) return reply(200, { success: true, idempotent: true, taskStatus: "COMPLETED" });
          return reply(409, { success: false, error: again.code });
        }
        return reply(v.status, { success: false, error: v.code });
      }
      if (kind === "progress") {
        if (assignment) { assignment.status = "RUNNING"; assignment.progress = Number(body.progress || 0); }
        return reply(200, { success: true, type: "task.progress" });
      }
      const digest = await sha256Hex(JSON.stringify(body.result ?? {}));
      if (kind === "failure") {
        lease.status = "FAILED";
        if (assignment) assignment.status = "FAILED";
        return reply(200, { success: true, type: "task.failure" });
      }
      const done = applyResult({ lease, resultDigest: digest, nowMs });
      if (done.ok) Object.assign(lease, done.lease);
      if (assignment) { assignment.status = "COMPLETED"; assignment.progress = 100; assignment.result = body.result ?? {}; }
      if (task) task.status = "COMPLETED";
      return reply(200, { success: true, type: "task.result", idempotent: done.idempotent, verified: true });
    },

    reclaimExpiredLeases() {
      const out = reclaimExpiredLeases(store.leases, clock());
      store.leases.splice(0, store.leases.length, ...out.leases);
      return { reclaimed: out.reclaimed, deleted: 0 };
    },

    schedule(profile = {}) {
      const nowMs = clock();
      const entries = [...store.nodes.values()].map((node) => ({ ...svc.nodeContext(node.node_id, nowMs), node }));
      return selectSchedulableNodes(entries, profile, { nowMs, policy });
    },
  };
  return svc;
}

export { NODE_STATES };
