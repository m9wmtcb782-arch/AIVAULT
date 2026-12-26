import { resolveDarkStarOwnerContext } from "./dark-star-owner-binding-resolver-v1.ts";
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function reject(fn: () => Promise<unknown>, code: string) {
  let actual = ""; try { await fn(); } catch (e) { actual = e instanceof Error ? e.message : String(e); }
  assert(actual === code, "expected " + code + ", got " + (actual || "no error"));
}
const req = (auth?: string) => new Request("https://aivault.invalid/owner", { headers: auth ? { Authorization: auth } : {} });
const active = { ownerUserId: "u1", agentId: "technical-dark-star" as const, status: "active" as const, grantedScopes: ["tool:status.read"], approvedAt: "2026-12-26T00:00:00Z", approvedBy: "owner-approver" };
const deps = {
  auth: { getUser: async (token: string) => token === "valid" ? { id: "u1" } : null },
  bindings: { find: async (userId: string, agentId: "technical-dark-star") => userId === "u1" && agentId === "technical-dark-star" ? active : null },
};
Deno.test("requires Authorization bearer and verified Auth user", async () => {
  await reject(() => resolveDarkStarOwnerContext(req(), deps), "AUTH_REQUIRED");
  await reject(() => resolveDarkStarOwnerContext(req("Bearer forged"), deps), "INVALID_AUTH");
  await reject(() => resolveDarkStarOwnerContext(new Request("https://aivault.invalid/owner?access_token=valid"), deps), "AUTH_REQUIRED");
});
Deno.test("only active approved binding for verified user is accepted", async () => {
  const context = await resolveDarkStarOwnerContext(req("Bearer valid"), deps);
  assert(context.principalUserId === "u1" && context.ownerUserId === "u1", "owner must match verified user");
  assert(context.agentId === "technical-dark-star", "agent must be fixed server-side");
  assert(context.grantedScopes.length === 1 && context.grantedScopes[0] === "tool:status.read", "scope mismatch");
});
Deno.test("missing, pending, revoked, and unapproved bindings fail closed", async () => {
  await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => null } }), "OWNER_BINDING_NOT_FOUND");
  for (const status of ["pending", "revoked"] as const) {
    await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => ({ ...active, status }) } }), "OWNER_BINDING_NOT_ACTIVE");
  }
  await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => ({ ...active, approvedAt: null }) } }), "OWNER_BINDING_APPROVAL_MISSING");
});
Deno.test("owner mismatch and privilege escalation fail closed", async () => {
  await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => ({ ...active, ownerUserId: "u2" }) } }), "OWNER_BINDING_MISMATCH");
  await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => ({ ...active, grantedScopes: ["tool:status.read", "tool:external.write"] }) } }), "OWNER_BINDING_SCOPE_INVALID");
  await reject(() => resolveDarkStarOwnerContext(req("Bearer valid"), { ...deps, bindings: { find: async () => ({ ...active, grantedScopes: [] }) } }), "OWNER_BINDING_SCOPE_INVALID");
});
