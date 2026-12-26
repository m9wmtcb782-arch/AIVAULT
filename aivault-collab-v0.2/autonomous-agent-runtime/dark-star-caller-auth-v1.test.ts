import { extractDarkStarBearerToken, resolveDarkStarTrustedCaller } from "./dark-star-caller-auth-v1.ts";
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function reject(fn: () => Promise<unknown>, code: string) {
  let actual = ""; try { await fn(); } catch (e) { actual = e instanceof Error ? e.message : String(e); }
  assert(actual === code, "expected " + code + ", got " + (actual || "no error"));
}
const req = (auth?: string) => new Request("https://aivault.invalid/tool", { headers: auth ? { Authorization: auth } : {} });
const deps = {
  auth: { getUser: async (token: string) => token === "ok" ? { id: "u1" } : null },
  taskAccess: { resolve: async (userId: string, taskId: string) => userId === "u1" && taskId === "t1"
    ? { ownerUserId: "u1", tenantId: "tenant1", authorizedTaskIds: ["t1", "t2"], grantedScopes: ["tool:status.read", "tool:browser.read", "tool:external.write"] }
    : null },
};
Deno.test("bearer header required; URL token rejected", async () => {
  let failed = false; try { extractDarkStarBearerToken(req()); } catch { failed = true; }
  assert(failed, "missing bearer must fail");
  await reject(() => resolveDarkStarTrustedCaller(new Request("https://aivault.invalid/tool?access_token=ok"), "t1", deps), "AUTH_REQUIRED");
});
Deno.test("verified user and server task record create least-privilege context", async () => {
  const caller = await resolveDarkStarTrustedCaller(req("Bearer ok"), "t1", deps);
  assert(caller.principalUserId === "u1" && caller.ownerUserId === "u1", "principal binding failed");
  assert(caller.agentId === "technical-dark-star" && caller.tenantId === "tenant1", "server identity binding failed");
  assert(caller.authorizedTaskIds.length === 1 && caller.authorizedTaskIds[0] === "t1", "task scope too broad");
  assert(caller.grantedScopes.length === 2 && !caller.grantedScopes.includes("tool:external.write"), "write scope not filtered");
});
Deno.test("invalid auth, missing task, unknown task and owner mismatch fail closed", async () => {
  await reject(() => resolveDarkStarTrustedCaller(req("Bearer bad"), "t1", deps), "INVALID_AUTH");
  await reject(() => resolveDarkStarTrustedCaller(req("Bearer ok"), "", deps), "TASK_ID_REQUIRED");
  await reject(() => resolveDarkStarTrustedCaller(req("Bearer ok"), "unknown", deps), "TASK_NOT_AUTHORIZED");
  const mismatch = { ...deps, taskAccess: { resolve: async () => ({ ownerUserId: "other", tenantId: "x", authorizedTaskIds: ["t1"], grantedScopes: [] }) } };
  await reject(() => resolveDarkStarTrustedCaller(req("Bearer ok"), "t1", mismatch), "OWNER_MISMATCH");
});
