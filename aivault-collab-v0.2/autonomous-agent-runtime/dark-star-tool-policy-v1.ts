/**
 * Dark Star OpenClaw tool policy v1 — isolated prototype / NOT DEPLOYED.
 *
 * This is a fail-closed policy gate, not an HTTP authentication handler.
 * The caller context MUST be constructed by trusted server code only after
 * verifying the Supabase Auth token and resolving owner/tenant/task access.
 * Never pass request-body identity, scopes, approvals, or tool metadata here.
 *
 * Phase 1 intentionally permits READ_ONLY + FREE tools only.
 */
export type DarkStarToolRisk =
  | "READ_ONLY"
  | "REVERSIBLE_WRITE"
  | "EXTERNAL_SIDE_EFFECT"
  | "IDENTITY_OR_FINANCIAL";

export type DarkStarCostClass = "FREE" | "PAID" | "TRIAL" | "UNKNOWN";

export type DarkStarTrustedCaller = {
  principalUserId: string;
  ownerUserId: string;
  tenantId: string;
  agentId: string;
  taskId: string;
  authorizedTaskIds: readonly string[];
  grantedScopes: readonly string[];
};

export type DarkStarToolDefinition = {
  name: string;
  version: string;
  enabled: boolean;
  risk: DarkStarToolRisk;
  costClass: DarkStarCostClass;
  permittedAgentIds: readonly string[];
  requiredScopes: readonly string[];
  maxInputBytes?: number;
};

export type DarkStarToolRequest = {
  requestId: string;
  name: string;
  input: Record<string, unknown>;
};

export type AuthorizedDarkStarToolCall = {
  policyVersion: "dark-star-tool-policy-v1";
  requestId: string;
  tool: string;
  toolVersion: string;
  agentId: "technical-dark-star";
  ownerUserId: string;
  tenantId: string;
  taskId: string;
  risk: "READ_ONLY";
  costClass: "FREE";
  input: Record<string, unknown>;
};

const MAX_DEFAULT_INPUT_BYTES = 8192;
const MAX_DEPTH = 8;
const MAX_NODES = 512;
const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function required(value: unknown, code: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(code);
  return value.trim();
}

function validateJson(value: unknown, depth: number, budget: { nodes: number }): void {
  budget.nodes += 1;
  if (budget.nodes > MAX_NODES) throw new Error("TOOL_INPUT_TOO_COMPLEX");
  if (depth > MAX_DEPTH) throw new Error("TOOL_INPUT_TOO_DEEP");
  if (value === null || typeof value === "boolean" || typeof value === "string") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("TOOL_INPUT_INVALID_NUMBER");
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) validateJson(item, depth + 1, budget);
    return;
  }
  if (typeof value !== "object") throw new Error("TOOL_INPUT_NOT_JSON");
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) throw new Error("TOOL_INPUT_NOT_PLAIN_OBJECT");
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.has(key)) throw new Error("TOOL_INPUT_FORBIDDEN_KEY");
    validateJson(item, depth + 1, budget);
  }
}

export class DarkStarToolPolicyV1 {
  private readonly tools = new Map<string, DarkStarToolDefinition>();

  constructor(definitions: readonly DarkStarToolDefinition[]) {
    for (const definition of definitions) {
      const name = required(definition.name, "INVALID_TOOL_CATALOG");
      required(definition.version, "INVALID_TOOL_CATALOG");
      if (this.tools.has(name)) throw new Error("DUPLICATE_TOOL_DEFINITION");
      if (!Array.isArray(definition.permittedAgentIds) || !Array.isArray(definition.requiredScopes)) {
        throw new Error("INVALID_TOOL_CATALOG");
      }
      this.tools.set(name, Object.freeze({
        ...definition,
        permittedAgentIds: Object.freeze([...definition.permittedAgentIds]),
        requiredScopes: Object.freeze([...definition.requiredScopes]),
      }));
    }
  }

  authorize(caller: DarkStarTrustedCaller, request: DarkStarToolRequest): AuthorizedDarkStarToolCall {
    const principalUserId = required(caller?.principalUserId, "CALLER_UNAUTHENTICATED");
    const ownerUserId = required(caller?.ownerUserId, "OWNER_CONTEXT_MISSING");
    const tenantId = required(caller?.tenantId, "TENANT_CONTEXT_MISSING");
    const agentId = required(caller?.agentId, "AGENT_IDENTITY_MISSING");
    const taskId = required(caller?.taskId, "TASK_CONTEXT_MISSING");
    const requestId = required(request?.requestId, "INVALID_TOOL_REQUEST");
    const toolName = required(request?.name, "INVALID_TOOL_REQUEST");

    if (principalUserId !== ownerUserId) throw new Error("OWNER_MISMATCH");
    if (agentId !== "technical-dark-star") throw new Error("AGENT_NOT_AUTHORIZED");
    if (!Array.isArray(caller.authorizedTaskIds) || !caller.authorizedTaskIds.includes(taskId)) {
      throw new Error("TASK_NOT_AUTHORIZED");
    }

    const definition = this.tools.get(toolName);
    if (!definition || !definition.enabled) throw new Error("TOOL_NOT_AUTHORIZED");
    if (!definition.permittedAgentIds.includes(agentId)) throw new Error("TOOL_AGENT_NOT_AUTHORIZED");
    if (definition.costClass !== "FREE") throw new Error("TOOL_COST_NOT_ALLOWED");
    if (definition.risk !== "READ_ONLY") throw new Error("TOOL_RISK_NOT_ALLOWED");

    const scopes = new Set(caller.grantedScopes ?? []);
    if (definition.requiredScopes.some(scope => !scopes.has(scope))) {
      throw new Error("TOOL_SCOPE_NOT_GRANTED");
    }

    const input = request.input;
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      throw new Error("INVALID_TOOL_INPUT");
    }
    validateJson(input, 0, { nodes: 0 });
    const inputBytes = new TextEncoder().encode(JSON.stringify(input)).byteLength;
    const maxBytes = Math.max(1, Math.min(definition.maxInputBytes ?? MAX_DEFAULT_INPUT_BYTES, MAX_DEFAULT_INPUT_BYTES));
    if (inputBytes > maxBytes) throw new Error("TOOL_INPUT_TOO_LARGE");

    return Object.freeze({
      policyVersion: "dark-star-tool-policy-v1",
      requestId,
      tool: definition.name,
      toolVersion: definition.version,
      agentId: "technical-dark-star",
      ownerUserId,
      tenantId,
      taskId,
      risk: "READ_ONLY",
      costClass: "FREE",
      input: structuredClone(input),
    });
  }
}
