import { createDarkStarSupabaseOwnerDependencies } from "./dark-star-owner-binding-supabase-adapter-v1.ts";
function assert(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
async function reject(fn: () => Promise<unknown>, code: string) {
  let actual = ""; try { await fn(); } catch (e) { actual = e instanceof Error ? e.message : String(e); }
  assert(actual === code, "expected " + code + ", got " + (actual || "no error"));
}
Deno.test("server configuration is required", () => {
  let failed = false; try { createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "not-url", serviceRoleKey: "" }); } catch (e) { failed = e instanceof Error && e.message === "SUPABASE_SERVER_CONFIG_INVALID"; }
  assert(failed, "invalid server config must fail");
});
Deno.test("Auth getUser uses caller bearer and never decodes JWT locally", async () => {
  let seenUrl = "", seenAuth = "", seenApiKey = "";
  const deps = createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "https://project.supabase.co/", serviceRoleKey: "server-secret" }, async (url, init) => {
    seenUrl = url; seenAuth = new Headers(init.headers).get("authorization") ?? ""; seenApiKey = new Headers(init.headers).get("apikey") ?? "";
    return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
  });
  const user = await deps.auth.getUser("caller-jwt");
  assert(user?.id === "user-1", "Auth user not resolved");
  assert(seenUrl === "https://project.supabase.co/auth/v1/user", "wrong Auth endpoint");
  assert(seenAuth === "Bearer caller-jwt" && seenApiKey === "server-secret", "Auth headers incorrect");
});
Deno.test("binding lookup is constrained to verified user and fixed Dark Star agent", async () => {
  let seenUrl = "", seenAuth = "";
  const deps = createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "server-secret" }, async (url, init) => {
    seenUrl = url; seenAuth = new Headers(init.headers).get("authorization") ?? "";
    return new Response(JSON.stringify([{ owner_user_id: "user-1", agent_id: "technical-dark-star", status: "active", granted_scopes: ["tool:status.read"], approved_at: "2026-12-26T00:00:00Z", approved_by: "approver-1" }]), { status: 200 });
  });
  const binding = await deps.bindings.find("user-1", "technical-dark-star");
  const parsed = new URL(seenUrl);
  assert(parsed.pathname === "/rest/v1/dark_star_runtime_owner_bindings", "wrong table endpoint");
  assert(parsed.searchParams.get("owner_user_id") === "eq.user-1", "owner filter missing");
  assert(parsed.searchParams.get("agent_id") === "eq.technical-dark-star", "agent filter missing");
  assert(seenAuth === "Bearer server-secret", "server role must be used only for table read");
  assert(binding?.status === "active" && binding.ownerUserId === "user-1", "binding not mapped");
});
Deno.test("empty, ambiguous, malformed, and failed binding lookups fail closed", async () => {
  const make = (body: unknown, status = 200) => createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "secret" }, async () => new Response(JSON.stringify(body), { status }));
  assert(await make([]).bindings.find("u1", "technical-dark-star") === null, "empty result must be null");
  await reject(() => make([{}, {}]).bindings.find("u1", "technical-dark-star"), "OWNER_BINDING_LOOKUP_AMBIGUOUS");
  await reject(() => make([{ owner_user_id: "u1", agent_id: "other", status: "active", granted_scopes: [], approved_at: null, approved_by: null }]).bindings.find("u1", "technical-dark-star"), "OWNER_BINDING_RECORD_INVALID");
  await reject(() => make({ error: "denied" }, 403).bindings.find("u1", "technical-dark-star"), "OWNER_BINDING_LOOKUP_FAILED");
});
Deno.test("invalid Auth credentials return no user; server failures are not silently accepted", async () => {
  const unauthorized = createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "secret" }, async () => new Response("{}", { status: 401 }));
  assert(await unauthorized.auth.getUser("bad") === null, "401 must not resolve user");
  const unavailable = createDarkStarSupabaseOwnerDependencies({ supabaseUrl: "https://project.supabase.co", serviceRoleKey: "secret" }, async () => new Response("{}", { status: 503 }));
  await reject(() => unavailable.auth.getUser("valid"), "SUPABASE_AUTH_LOOKUP_FAILED");
});
