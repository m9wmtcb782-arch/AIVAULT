// 離線測試：不需要任何真實金鑰，不連正式 Supabase，不呼叫任何付費 provider。
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  assertPaidApiEnabled,
  createMemoryUsageCounter,
  decidePaidApiAccess,
  PAID_API_DAILY_CAP_REACHED,
  PAID_API_DISABLED,
  PAID_API_FORBIDDEN,
  paidApiEnabled,
  paidApiGate,
  parseDailyCap,
  parseDeveloperUserIds,
} from "../../supabase/functions/_shared/paid_api_access.ts";
import {
  AGENT_ID_HEADER,
  AGENT_KEY_HEADER,
  createCommentaryAuthenticator,
  sha256Hex,
  supabaseUserJwtVerifier,
} from "../../supabase/functions/_shared/commentary_access_guard.ts";

const OWNER = "11111111-1111-4111-8111-111111111111";
const DEV = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PLAIN_USER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; // 已登入但不在開發者名單
const JWT_DEV = "jwt.developer";
const JWT_PLAIN = "jwt.plain-user";
const AGENT_KEY = "avk_test_agent_key_000000000000000000000000000";

async function makeAuth(revoked: string[] = []) {
  return createCommentaryAuthenticator({
    verifyUserJwt: async (t) => (t === JWT_DEV ? DEV : t === JWT_PLAIN ? PLAIN_USER : null),
    agentKeyHashes: { "technical-dark-star": [await sha256Hex(AGENT_KEY)] },
    revokedAgentIds: revoked,
    agentOwnerUserId: OWNER,
  });
}

async function decide(
  headers: Record<string, string>,
  o: { enabled?: boolean; devs?: string[]; revoked?: string[]; cap?: number } = {},
) {
  return decidePaidApiAccess(new Request("https://x.test/paid", { method: "POST", headers }), {
    enabled: o.enabled ?? true,
    authenticate: await makeAuth(o.revoked),
    developerUserIds: new Set(o.devs ?? [DEV]),
    dailyCap: o.cap ?? 50,
    counter: createMemoryUsageCounter(),
  });
}
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const agent = (key = AGENT_KEY, id = "technical-dark-star") => ({ [AGENT_ID_HEADER]: id, [AGENT_KEY_HEADER]: key });

Deno.test("匿名：403", async () => {
  const d = await decide({});
  assertEquals(d.ok, false);
  if (!d.ok) { assertEquals(d.status, 403); assertEquals(d.code, PAID_API_FORBIDDEN); }
  // 只帶公開的 anon key（不是使用者 session）也一樣
  const anon = await decide(bearer("public.anon.key"));
  assertEquals(anon.ok, false);
});

Deno.test("已登入但不是開發者：403", async () => {
  const d = await decide(bearer(JWT_PLAIN));
  assertEquals(d.ok, false);
  if (!d.ok) { assertEquals(d.status, 403); assertEquals(d.code, PAID_API_FORBIDDEN); }
});

Deno.test("開發者（伺服器端名單內）：通過", async () => {
  const d = await decide(bearer(JWT_DEV));
  assertEquals(d.ok, true);
  if (d.ok) assertEquals(d.caller, "user:" + DEV);
});

Deno.test("名單為空：誰都不能進，包含原本的開發者", async () => {
  assertEquals((await decide(bearer(JWT_DEV), { devs: [] })).ok, false);
  assertEquals(parseDeveloperUserIds("").size, 0);
  assertEquals(parseDeveloperUserIds(undefined).size, 0);
});

Deno.test("名單解析：只收合法 UUID，忽略名稱／email／亂字串，不分大小寫", () => {
  const s = parseDeveloperUserIds(` ${DEV.toUpperCase()}, nick@example.com , developer ,not-a-uuid,${PLAIN_USER}`);
  assertEquals([...s].sort(), [DEV, PLAIN_USER].sort());
});

Deno.test("有效的 agent 金鑰：通過", async () => {
  const d = await decide(agent());
  assertEquals(d.ok, true);
  if (d.ok) assertEquals(d.caller, "agent:technical-dark-star");
});

Deno.test("已撤銷的 agent：即使金鑰正確也 403", async () => {
  const d = await decide(agent(), { revoked: ["technical-dark-star"] });
  assertEquals(d.ok, false);
  if (!d.ok) assertEquals(d.status, 403);
});

Deno.test("錯誤金鑰、只冒充 agent 名稱或 User-Agent：403", async () => {
  const spoofs: Record<string, string>[] = [
    agent("avk_wrong_key_0000000000000000000000000000000"),
    { [AGENT_ID_HEADER]: "technical-dark-star" },
    { "user-agent": "AIVAULT-DarkStar/1.0 internal", "x-aivault-internal": "true" },
    // 帶 agent 標頭但金鑰錯時，就算同時附了開發者 token 也不能退回使用者驗證
    { ...bearer(JWT_DEV), [AGENT_ID_HEADER]: "technical-dark-star" },
  ];
  for (const h of spoofs) {
    const d = await decide(h);
    assertEquals(d.ok, false);
    if (!d.ok) assertEquals(d.status, 403);
  }
});

Deno.test("全域開關關閉（預設）：開發者、agent、匿名全部 403 PAID_API_DISABLED", async () => {
  for (const h of [bearer(JWT_DEV), agent(), {}]) {
    const d = await decide(h, { enabled: false });
    assertEquals(d.ok, false);
    if (!d.ok) { assertEquals(d.status, 403); assertEquals(d.code, PAID_API_DISABLED); }
  }
  assertEquals(paidApiEnabled(() => undefined), false);
  assertEquals(paidApiEnabled((n) => ({ AIVAULT_PAID_API_ENABLED: "yes" })[n]), false);
  assertEquals(paidApiEnabled((n) => ({ AIVAULT_PAID_API_ENABLED: "1" })[n]), true);
  assertEquals(paidApiEnabled((n) => ({ AIVAULT_PAID_API_ENABLED: "true" })[n]), true);
  let threw = false;
  try { assertPaidApiEnabled(() => undefined); } catch (e) { threw = (e as Error).message === PAID_API_DISABLED; }
  assertEquals(threw, true);
  assertPaidApiEnabled((n) => ({ AIVAULT_PAID_API_ENABLED: "1" })[n]);
});

Deno.test("不信任 user_metadata／app_metadata：只看伺服器驗出的 user id", async () => {
  const fake = (async () =>
    new Response(JSON.stringify({ id: PLAIN_USER, user_metadata: { role: "developer", developer: true }, app_metadata: { role: "owner" } }), { status: 200 })) as typeof fetch;
  const auth = createCommentaryAuthenticator({
    verifyUserJwt: supabaseUserJwtVerifier("https://example.supabase.co", "anon-placeholder", fake),
    agentKeyHashes: {}, agentOwnerUserId: OWNER,
  });
  const d = await decidePaidApiAccess(new Request("https://x.test", { method: "POST", headers: bearer("any") }), {
    enabled: true, authenticate: auth, developerUserIds: new Set([DEV]), dailyCap: 50, counter: createMemoryUsageCounter(),
  });
  assertEquals(d.ok, false);
});

Deno.test("每日上限：每位呼叫者各自計算，超過回 429，隔天重算", async () => {
  const counter = createMemoryUsageCounter();
  let day = "2026-12-05";
  const run = async (h: Record<string, string>, cap = 2) =>
    decidePaidApiAccess(new Request("https://x.test", { method: "POST", headers: h }), {
      enabled: true, authenticate: await makeAuth(), developerUserIds: new Set([DEV]), dailyCap: cap, counter,
      now: () => new Date(day + "T01:00:00Z"),
    });
  assertEquals((await run(bearer(JWT_DEV))).ok, true);
  assertEquals((await run(bearer(JWT_DEV))).ok, true);
  const third = await run(bearer(JWT_DEV));
  assertEquals(third.ok, false);
  if (!third.ok) { assertEquals(third.status, 429); assertEquals(third.code, PAID_API_DAILY_CAP_REACHED); }
  assertEquals((await run(agent())).ok, true); // agent 另計
  day = "2026-12-06";
  assertEquals((await run(bearer(JWT_DEV))).ok, true);
  assertEquals((await run(bearer(JWT_DEV), 0)).ok, false); // cap=0 全部拒絕
  assertEquals(parseDailyCap(undefined), 50);
  assertEquals(parseDailyCap("abc"), 50);
  assertEquals(parseDailyCap("-3"), 50);
  assertEquals(parseDailyCap("7"), 7);
  assertEquals(parseDailyCap("0"), 0);
});

Deno.test("paidApiGate 從環境變數組態：未設定任何 env 時全部拒絕；設定後開發者與 agent 通過", async () => {
  const mk = (env: Record<string, string>) => (n: string) => env[n];
  const r = (h: Record<string, string>) => new Request("https://x.test", { method: "POST", headers: h });
  // 沒有任何 env
  const none = await paidApiGate(r(bearer(JWT_DEV)), "t", { env: mk({}), authenticate: await makeAuth() });
  assertEquals(none?.status, 403);
  assertEquals((await none!.json()).error, PAID_API_DISABLED);
  const env = {
    AIVAULT_PAID_API_ENABLED: "1",
    AIVAULT_DEVELOPER_USER_IDS: DEV,
    AIVAULT_PAID_API_DAILY_CAP: "1000",
  };
  const auth = await makeAuth();
  assertEquals(await paidApiGate(r(bearer(JWT_DEV)), "t", { env: mk(env), authenticate: auth }), null);
  assertEquals(await paidApiGate(r(agent()), "t", { env: mk(env), authenticate: auth }), null);
  const plain = await paidApiGate(r(bearer(JWT_PLAIN)), "t", { env: mk(env), authenticate: auth });
  assertEquals(plain?.status, 403);
  assertEquals((await plain!.json()).error, PAID_API_FORBIDDEN);
  const anon = await paidApiGate(r({}), "t", { env: mk(env), authenticate: auth, headers: { "access-control-allow-origin": "*" } });
  assertEquals(anon?.status, 403);
  assertEquals(anon?.headers.get("access-control-allow-origin"), "*");
});
