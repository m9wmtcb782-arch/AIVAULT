// 離線測試：不需要任何真實金鑰，不連正式 Supabase。
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import {
  AGENT_ID_HEADER,
  AGENT_KEY_HEADER,
  commentaryAuthenticatorFromEnv,
  createCommentaryAuthenticator,
  parseAgentKeyAllowlist,
  sha256Hex,
  supabaseUserJwtVerifier,
  withCommentaryAccessGuard,
} from "../../supabase/functions/_shared/commentary_access_guard.ts";

const OWNER = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const VALID_JWT = "user.jwt.valid";
// 測試用假金鑰（非真實金鑰），執行時才產生雜湊
const DARK_STAR_KEY = "avk_test_dark_star_0000000000000000000000000000";
const DAWN_KEY = "avk_test_dawn_light_000000000000000000000000000";

async function makeAuth(overrides: { revoked?: string[]; owner?: string | null } = {}) {
  return createCommentaryAuthenticator({
    verifyUserJwt: async (token) => (token === VALID_JWT ? USER : null),
    agentKeyHashes: {
      "technical-dark-star": [await sha256Hex(DARK_STAR_KEY)],
      "dawn-light": [await sha256Hex(DAWN_KEY)],
    },
    revokedAgentIds: overrides.revoked ?? [],
    agentOwnerUserId: overrides.owner === undefined ? OWNER : overrides.owner,
  });
}

function req(headers: Record<string, string> = {}, method = "GET") {
  return new Request("https://example.test/commentary-api/cases", { method, headers });
}

// 受保護端點：讀（GET）與寫（POST）都經過同一道防護
async function protectedEndpoint() {
  const auth = await makeAuth();
  let reached = 0;
  const handler = withCommentaryAccessGuard(auth, (_r, p) => {
    reached++;
    return new Response(JSON.stringify(p), { status: 200 });
  });
  return { handler, reached: () => reached };
}

Deno.test("未登入使用者：讀與寫都被拒（401），handler 不執行", async () => {
  const { handler, reached } = await protectedEndpoint();
  assertEquals((await handler(req())).status, 401);
  assertEquals((await handler(req({}, "POST"))).status, 401);
  assertEquals((await handler(req({ authorization: "Bearer not-a-real-session" }))).status, 401);
  assertEquals(reached(), 0);
});

Deno.test("已登入使用者：通過，principal 為本人", async () => {
  const { handler } = await protectedEndpoint();
  for (const method of ["GET", "POST"]) {
    const res = await handler(req({ authorization: `Bearer ${VALID_JWT}` }, method));
    assertEquals(res.status, 200);
    assertEquals(await res.json(), { userId: USER, kind: "user" });
  }
});

Deno.test("有效的內部 agent 金鑰：不需使用者登入即可進入", async () => {
  const { handler } = await protectedEndpoint();
  const res = await handler(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY }, "POST"));
  assertEquals(res.status, 200);
  assertEquals(await res.json(), { userId: OWNER, kind: "agent", agentId: "technical-dark-star" });
  const dawn = await (await makeAuth())(req({ [AGENT_ID_HEADER]: "dawn-light", [AGENT_KEY_HEADER]: DAWN_KEY }));
  assertEquals(dawn?.agentId, "dawn-light");
});

Deno.test("無效金鑰、別的 agent 的金鑰、未列入 allowlist 的 agent：拒絕", async () => {
  const auth = await makeAuth();
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: "avk_wrong_key_000000000000000000000000000000" })), null);
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DAWN_KEY })), null);
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "unknown-agent", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: "short" })), null);
});

Deno.test("已撤銷的 agent：即使金鑰正確也拒絕，其他 agent 不受影響", async () => {
  const auth = await makeAuth({ revoked: ["technical-dark-star"] });
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
  assertEquals((await auth(req({ [AGENT_ID_HEADER]: "dawn-light", [AGENT_KEY_HEADER]: DAWN_KEY })))?.kind, "agent");
  // 從 allowlist 移除雜湊也等於撤銷
  const removed = parseAgentKeyAllowlist(JSON.stringify({ "dawn-light": await sha256Hex(DAWN_KEY) }));
  const auth2 = createCommentaryAuthenticator({ verifyUserJwt: async () => null, agentKeyHashes: removed, agentOwnerUserId: OWNER });
  assertEquals(await auth2(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
});

Deno.test("冒充 AI 名稱或 User-Agent、沒有金鑰：拒絕", async () => {
  const { handler, reached } = await protectedEndpoint();
  const spoofs: Record<string, string>[] = [
    { [AGENT_ID_HEADER]: "technical-dark-star" },
    { [AGENT_ID_HEADER]: encodeURIComponent("暗星") },
    { [AGENT_ID_HEADER]: "dawn-light", "x-agent-name": encodeURIComponent("曙光") },
    { "user-agent": "AIVAULT-DarkStar/1.0 (internal agent)" },
    { "user-agent": "Dawn-Light-Agent", "x-agent-name": encodeURIComponent("曙光"), "x-aivault-internal-agent": "true" },
    { [AGENT_KEY_HEADER]: DARK_STAR_KEY }, // 有金鑰但沒宣告 agent id
  ];
  for (const headers of spoofs) assertEquals((await handler(req(headers, "POST"))).status, 401);
  assertEquals(reached(), 0);
});

Deno.test("帶了 agent 標頭但金鑰錯誤時，不會退回使用 Bearer token", async () => {
  const auth = await makeAuth();
  assertEquals(await auth(req({ authorization: `Bearer ${VALID_JWT}`, [AGENT_ID_HEADER]: "technical-dark-star" })), null);
});

Deno.test("未設定 AIVAULT_AGENT_OWNER_USER_ID 或設定錯誤：agent 通道關閉（fail closed）", async () => {
  for (const owner of [null, "", "not-a-uuid"]) {
    const auth = await makeAuth({ owner });
    assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
  }
});

Deno.test("allowlist 解析：格式錯誤或明文金鑰一律忽略", async () => {
  assertEquals(parseAgentKeyAllowlist(undefined), {});
  assertEquals(parseAgentKeyAllowlist("not json"), {});
  assertEquals(parseAgentKeyAllowlist("[]"), {});
  assertEquals(parseAgentKeyAllowlist(JSON.stringify({ "technical-dark-star": DARK_STAR_KEY })), {});
  const h = await sha256Hex(DARK_STAR_KEY);
  assertEquals(parseAgentKeyAllowlist(JSON.stringify({ "technical-dark-star": [h.toUpperCase(), "bad"], "Bad Id": h })), { "technical-dark-star": [h] });
});

Deno.test("從環境變數建立：未設定任何 secret 時全部拒絕", async () => {
  const auth = commentaryAuthenticatorFromEnv(() => undefined, async () => null);
  assertEquals(await auth(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
  assertEquals(await auth(req({ authorization: `Bearer ${VALID_JWT}` })), null);
  const env: Record<string, string> = {
    AIVAULT_INTERNAL_AGENT_KEYS_SHA256: JSON.stringify({ "technical-dark-star": await sha256Hex(DARK_STAR_KEY) }),
    AIVAULT_REVOKED_AGENT_IDS: "",
    AIVAULT_AGENT_OWNER_USER_ID: OWNER,
  };
  const auth2 = commentaryAuthenticatorFromEnv((n) => env[n], async () => null);
  assertEquals((await auth2(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })))?.agentId, "technical-dark-star");
  env.AIVAULT_REVOKED_AGENT_IDS = "technical-dark-star";
  const auth3 = commentaryAuthenticatorFromEnv((n) => env[n], async () => null);
  assertEquals(await auth3(req({ [AGENT_ID_HEADER]: "technical-dark-star", [AGENT_KEY_HEADER]: DARK_STAR_KEY })), null);
});

Deno.test("Supabase Auth 驗證器：只有 /auth/v1/user 回 200 且有 id 才通過", async () => {
  const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("authorization");
    return auth === `Bearer ${VALID_JWT}`
      ? new Response(JSON.stringify({ id: USER }), { status: 200 })
      : new Response("{}", { status: 401 });
  }) as typeof fetch;
  const verify = supabaseUserJwtVerifier("https://example.supabase.co", "anon-placeholder", fakeFetch);
  assertEquals(await verify(VALID_JWT), USER);
  assertEquals(await verify("forged"), null);
  assertEquals(await supabaseUserJwtVerifier("", "", fakeFetch)(VALID_JWT), null);
});

Deno.test("OPTIONS preflight 交給 handler（principal = null），不需驗證", async () => {
  const auth = await makeAuth();
  const handler = withCommentaryAccessGuard(auth, (_r, p) => new Response(null, { status: p === null ? 204 : 500 }));
  assertEquals((await handler(req({}, "OPTIONS"))).status, 204);
});
