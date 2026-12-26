/** Offline tests for the trusted Dark Star auth context builder. */
import { DarkStarTrustedContextBuilderV1, type DarkStarAuthVerifier, type DarkStarTaskAuthorityResolver } from "./dark-star-auth-context-v1.ts";

function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function expectReject(fn: () => Promise<unknown>, code: string) {
  let actual = "";
  try { await fn(); } catch (error) { actual = error instanceof Error ? error.message : String(error); }
  assert(actual === code, "expected " + code + ", received " + (actual || "no error"));
}
const auth: DarkStarAuthVerifier = { async getUser(token) { return token === "valid-token" ? { id: "user-1" } : null; } };
const authority = { taskId: "task-1", ownerUserId: "user-1", tenantId: "tenant-1", status: "ACTIVE" as const, allowedToolScopes: ["tool:status.read", "tool:external.write", "tool:browser.read"] };
const tasks: DarkStarTaskAuthorityResolver = { async resolveTask(id) { return id === authority.taskId ? authority : null; } };
const builder = new DarkStarTrustedContextBuilderV1(auth, tasks);

Deno.test("verified bearer and authoritative task produce fixed Dark Star context", async () => {
  const context = await builder.build({ authorizationHeader: "Bearer valid-token", requestedTaskId: "task-1" });
  assert(context.principalUserId === "user-1", "principal not from auth");
  assert(context.agentId === "technical-dark-star", "agent identity must be fixed");
  assert(context.tenantId === "tenant-1", "tenant not from authority record");
  assert(context.grantedScopes.length === 2 && context.grantedScopes.includes("tool:status.read"), "read scopes not filtered correctly");
  assert(!context.grantedScopes.includes("tool:external.write"), "write scope must not be granted");
});

Deno.test("missing and malformed bearer headers are rejected", async () => {
  await expectReject(() => builder.build({ authorizationHeader: null, requestedTaskId: "task-1" }), "CALLER_UNAUTHENTICATED");
  await expectReject(() => builder.build({ authorizationHeader: "Basic valid-token", requestedTaskId: "task-1" }), "CALLER_UNAUTHENTICATED");
  await expectReject(() => builder.build({ authorizationHeader: "Bearer ", requestedTaskId: "task-1" }), "CALLER_UNAUTHENTICATED");
});

Deno.test("invalid and expired tokens are rejected by auth verifier", async () => {
  await expectReject(() => builder.build({ authorizationHeader: "Bearer invalid", requestedTaskId: "task-1" }), "CALLER_UNAUTHENTICATED");
});

Deno.test("unknown task and cross-owner task are rejected", async () => {
  await expectReject(() => builder.build({ authorizationHeader: "Bearer valid-token", requestedTaskId: "missing" }), "TASK_NOT_AUTHORIZED");
  const crossOwner = new DarkStarTrustedContextBuilderV1(auth, { async resolveTask() { return { ...authority, ownerUserId: "other-user" }; } });
  await expectReject(() => crossOwner.build({ authorizationHeader: "Bearer valid-token", requestedTaskId: "task-1" }), "OWNER_MISMATCH");
});

Deno.test("inactive tasks are rejected", async () => {
  const inactive = new DarkStarTrustedContextBuilderV1(auth, { async resolveTask() { return { ...authority, status: "COMPLETED" as "ACTIVE" }; } });
  await expectReject(() => inactive.build({ authorizationHeader: "Bearer valid-token", requestedTaskId: "task-1" }), "TASK_NOT_AUTHORIZED");
});
