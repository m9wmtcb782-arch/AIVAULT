// TASK-487-A DRAFT — NOT DEPLOYED, NOT WIRED into supabase/functions/aivault-compute-coordinator.
//
// Shadow-mode admission gate for a future Coordinator integration (PR #487 §54.6 Stage A).
// Default mode is "shadow": the gate evaluates and reports a decision but never blocks, so
// existing callers keep their current behaviour until caller migration and owner approval.
// Enforcement ("enforce") is intentionally not enabled anywhere by this draft.

import {
  DEFAULT_POLICY,
  authenticateNodeRequest,
  classifyNode,
  evaluateTaskEligibility,
} from "../admission-core.mjs";

export type GateMode = "shadow" | "enforce";

export interface AdmissionStore {
  findCredentialsByHash(hash: string): Promise<Array<Record<string, unknown>>>;
  getBinding(nodeId: string): Promise<Record<string, unknown> | null>;
  recordNonce(nodeId: string, nonce: string, nowMs: number, retentionMs: number): Promise<boolean>;
}

export interface GateDecision {
  mode: GateMode;
  allowed: boolean;          // effective decision (always true in shadow mode)
  would_allow: boolean;      // decision the gate would take under enforcement
  status: number;
  code: string | null;
  node_id: string | null;
  admission_state: string | null;
  reasons: string[];
}

const NODE_OPERATIONS = new Set([
  "node.heartbeat", "node.capability", "task.request", "task.progress", "task.result", "task.completion", "task.failure",
]);

export async function evaluateCoordinatorAdmission(input: {
  headers: Headers | Record<string, string>;
  body: Record<string, unknown>;
  store: AdmissionStore;
  node?: Record<string, unknown> | null;
  capabilityEvidence?: Record<string, unknown> | null;
  profile?: Record<string, unknown>;
  nowMs?: number;
  mode?: GateMode;
}): Promise<GateDecision> {
  const mode: GateMode = input.mode === "enforce" ? "enforce" : "shadow";
  const nowMs = input.nowMs ?? Date.now();
  const type = String(input.body?.type ?? "");
  const operation = type === "task.completion" ? "task.result" : type;
  const decide = (wouldAllow: boolean, status: number, code: string | null, nodeId: string | null, state: string | null, reasons: string[]): GateDecision => ({
    mode,
    allowed: mode === "shadow" ? true : wouldAllow,
    would_allow: wouldAllow,
    status: mode === "shadow" ? 200 : status,
    code,
    node_id: nodeId,
    admission_state: state,
    reasons,
  });

  if (type === "node.register") {
    return decide(false, 403, "ENROLLMENT_APPROVAL_REQUIRED", null, null, ["CLIENT_SELF_REGISTRATION_NOT_TRUSTED"]);
  }
  if (!NODE_OPERATIONS.has(type)) {
    // Non-node routes keep their own principal class (user / internal service); out of scope here.
    return decide(true, 200, null, null, null, ["NOT_A_NODE_OPERATION"]);
  }

  const auth = await authenticateNodeRequest({
    headers: input.headers as Record<string, string>,
    body: input.body,
    operation,
    store: input.store as never,
    nowMs,
    policy: DEFAULT_POLICY,
  }) as { ok: boolean; status: number; code?: string; node_id?: string; binding?: Record<string, unknown> };
  if (!auth.ok) return decide(false, auth.status, auth.code ?? "NODE_AUTH_FAILED", auth.node_id ?? null, null, [auth.code ?? "NODE_AUTH_FAILED"]);

  const nodeId = String(auth.node_id);
  if (operation === "task.request") {
    const node = { ...(input.node ?? {}), node_id: nodeId } as Record<string, unknown> & { node_id: string };
    const c = classifyNode(node, {
      credential: { node_id: nodeId, status: "ACTIVE" },
      registration: auth.binding,
      capabilityEvidence: input.capabilityEvidence ?? null,
      nowMs,
      policy: DEFAULT_POLICY,
    });
    const e = evaluateTaskEligibility(c, input.profile ?? {});
    if (!e.eligible) return decide(false, 409, "NODE_NOT_SCHEDULABLE", nodeId, c.state, e.reasons);
    return decide(true, 200, null, nodeId, c.state, []);
  }
  return decide(true, 200, null, nodeId, null, []);
}
