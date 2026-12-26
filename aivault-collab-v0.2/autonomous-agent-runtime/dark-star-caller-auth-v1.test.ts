/** Offline-only tests for Dark Star caller auth adapter v1. NOT DEPLOYED. */
import { extractDarkStarBearerToken, resolveDarkStarTrustedCaller } from "./dark-star-caller-auth-v1.ts";

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message);
}
async function expectReject(fn: () => Promise<unknown>, code: string) {
  let actual = "";
  try { await fn(); } catch (error) { actual = error instanceof Error ? error.message : String(error); }
  assert(actual === code, "expected " + code + ", received " + (actual || "no error"));
}
const request = (authorization?: string) => new Request("https://aivault.invalid/tool", {
  method: "POST",
  headers: authorization ? { Authorization: authorization, "Content-Type": "application/json" } : { "Content-Type": "application/json" },
});
const deps = {
  auth: { getUser: async (token: string) => token === "valid-token" ? { id: "user-1" } : null },
  taskAccess: {
    resolve: async (userId: string, taskId: string) => userId === "user-1" && taskId === "task-1"
      ? { ownerUserId: "user-1", tenantId: "tenant-1", authorizedTaskIds: ["task-1"], grantedScopes: ["tool:status.read"] }
      : null,
  },
};

Deno.test("bearer token is required", () => {
  let rejected = false;
  try { extractDarkStarBearerToken(request()); } catch (error) { rejected = error instanceof Error && error.message === "AUTH_REQUIRED"; }
  assert(rejected, "missing Authorization must fail");
});

Deno.test("query-string token is never accepted", async () => {
  await expectReject(() => resolveDarkStarTrustedCaller(new Request("https://aivault.invalid/tool?access_token=valid-token"), "task-1", deps), "AUTH_REQUIRED");
});

Deno.test("only a verified Supabase user creates trusted caller context", async () => {
  await expectReject(() => resolveDarkStarTrustedCaller(request("Bearer forged-token"), "task-1", deps), "INVALID_AUTH");
  const caller = await resolveDarkStarTrustedCaller(request("Bearer valid-token"), "task-1", deps);
  assert(caller.principalUserId === "user-1" && caller.ownerUserId === "user-1", "verified owner missing");
  assert(caller.agentId === "technical-dark-star" && caller.taskId === "task-1", "server-bound identity missing");
});

Deno.test("task ID is required and must be resolved by trusted access store", async () => {
  await expectReject(() => resolveDarkStarTrustedCaller(request("Bearer valid-token"), "", deps), "TASK_ID_REQUIRED");
  await expectReject(() => resolveDarkStarTrustedCaller(request("Bearer valid-token"), "task-other", deps), "TASK_NOT_AUTHORIZED");
});

Deno.test("owner mismatch and malformed task grant fail closed", async () => {
  const mismatch = {
    auth: deps.auth,
    taskAccess: { resolve: async () => ({ ownerUserId: "other-user", tenantId: "tenant-1", authorizedTaskIds: ["task-1"], grantedScopes: [] }) },
  };
  await expectReject(() => resolveDarkStarTrustedCaller(request("Bearer valid-token"), "task-1", mismatch), "OWNER_MISMATCH");
  const malformed = {
    auth: deps.auth,
    taskAccess: { resolve: async () => ({ ownerUserId: "user-1", tenantId: "", authorizedTaskIds: [], grantedScopes: [] }) },
  };
  await expectReject(() => resolveDarkStarTrustedCaller(request("Bearer valid-token"), "task-1", malformed), "TASK_GRANT_INVALID");
});

Deno.test("caller cannot supply agent identity, tenant, or scopes", async () => {
  const caller = await resolveDarkStarTrustedCaller(request("Bearer valid-token"), "task-1", deps);
  assert(caller.agentId === "technical-dark-star", "agent identity must be fixed server-side");
  assert(caller.tenantId === "tenant-1", "tenant must come from trusted resolver");
  assert(caller.grantedScopes.includes("tool:status.read"), "scopes must come from trusted resolver");
});
