/** Offline-only tests for Dark Star OpenClaw tool policy v1. NOT DEPLOYED. */
import { DarkStarToolPolicyV1, type DarkStarTrustedCaller, type DarkStarToolDefinition } from "./dark-star-tool-policy-v1.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
function expectReject(fn: () => unknown, code: string) {
  let actual = "";
  try { fn(); } catch (error) { actual = error instanceof Error ? error.message : String(error); }
  assert(actual === code, "expected " + code + ", received " + (actual || "no error"));
}
const caller: DarkStarTrustedCaller = {
  principalUserId: "user-1",
  ownerUserId: "user-1",
  tenantId: "tenant-1",
  agentId: "technical-dark-star",
  taskId: "task-1",
  authorizedTaskIds: ["task-1"],
  grantedScopes: ["tool:status.read"],
};
const base: DarkStarToolDefinition = {
  name: "status.read",
  version: "1.0.0",
  enabled: true,
  risk: "READ_ONLY",
  costClass: "FREE",
  permittedAgentIds: ["technical-dark-star"],
  requiredScopes: ["tool:status.read"],
};
const request = { requestId: "request-1", name: "status.read", input: { section: "health" } };

Deno.test("free read-only tool is authorized for trusted Dark Star task", () => {
  const result = new DarkStarToolPolicyV1([base]).authorize(caller, request);
  assert(result.tool === "status.read" && result.risk === "READ_ONLY" && result.costClass === "FREE", "wrong policy result");
  assert(result.taskId === "task-1" && result.ownerUserId === "user-1", "caller binding lost");
});

Deno.test("owner mismatch is rejected", () => {
  expectReject(() => new DarkStarToolPolicyV1([base]).authorize({ ...caller, principalUserId: "other" }, request), "OWNER_MISMATCH");
});

Deno.test("unknown or disabled tools are rejected", () => {
  expectReject(() => new DarkStarToolPolicyV1([]).authorize(caller, request), "TOOL_NOT_AUTHORIZED");
  expectReject(() => new DarkStarToolPolicyV1([{ ...base, enabled: false }]).authorize(caller, request), "TOOL_NOT_AUTHORIZED");
});

Deno.test("agent identity and tool allowlist are enforced", () => {
  expectReject(() => new DarkStarToolPolicyV1([base]).authorize({ ...caller, agentId: "other-agent" }, request), "AGENT_NOT_AUTHORIZED");
  expectReject(() => new DarkStarToolPolicyV1([{ ...base, permittedAgentIds: ["other-agent"] }]).authorize(caller, request), "TOOL_AGENT_NOT_AUTHORIZED");
});

Deno.test("task ownership and tool scopes are enforced", () => {
  expectReject(() => new DarkStarToolPolicyV1([base]).authorize({ ...caller, authorizedTaskIds: [] }, request), "TASK_NOT_AUTHORIZED");
  expectReject(() => new DarkStarToolPolicyV1([base]).authorize({ ...caller, grantedScopes: [] }, request), "TOOL_SCOPE_NOT_GRANTED");
});

Deno.test("paid, trial, unknown and write tools are denied", () => {
  for (const costClass of ["PAID", "TRIAL", "UNKNOWN"] as const) {
    expectReject(() => new DarkStarToolPolicyV1([{ ...base, costClass }]).authorize(caller, request), "TOOL_COST_NOT_ALLOWED");
  }
  for (const risk of ["REVERSIBLE_WRITE", "EXTERNAL_SIDE_EFFECT", "IDENTITY_OR_FINANCIAL"] as const) {
    expectReject(() => new DarkStarToolPolicyV1([{ ...base, risk }]).authorize(caller, request), "TOOL_RISK_NOT_ALLOWED");
  }
});

Deno.test("model-supplied risk and cost fields cannot override server catalog", () => {
  const forged = { ...request, risk: "READ_ONLY", costClass: "FREE" } as typeof request;
  expectReject(() => new DarkStarToolPolicyV1([{ ...base, risk: "EXTERNAL_SIDE_EFFECT" }]).authorize(caller, forged), "TOOL_RISK_NOT_ALLOWED");
});

Deno.test("non-JSON, dangerous keys and oversized inputs are rejected", () => {
  const policy = new DarkStarToolPolicyV1([base]);
  expectReject(() => policy.authorize(caller, { ...request, input: { value: undefined } }), "TOOL_INPUT_NOT_JSON");
  const polluted = JSON.parse('{"__proto__":{"admin":true}}');
  expectReject(() => policy.authorize(caller, { ...request, input: polluted }), "TOOL_INPUT_FORBIDDEN_KEY");
  expectReject(() => policy.authorize(caller, { ...request, input: { text: "x".repeat(9000) } }), "TOOL_INPUT_TOO_LARGE");
});

Deno.test("duplicate tool definitions are rejected", () => {
  expectReject(() => new DarkStarToolPolicyV1([base, base]), "DUPLICATE_TOOL_DEFINITION");
});
