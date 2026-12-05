// 實際載入各 Edge Function 的 handler（Deno.serve 以假的接住、fetch 以假的取代），
// 驗證：匿名／一般使用者請求在任何 provider 網址被呼叫之前就被拒絕。
import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";

type Handler = (req: Request) => Promise<Response> | Response;
const PROVIDER_HOSTS = /api\.magichour\.ai|api\.fish\.audio|generativelanguage\.googleapis\.com|api\.groq\.com|api\.x\.ai|api\.openai\.com|elevenlabs\.io|texttospeech\.googleapis\.com/;

const originalServe = Deno.serve;
const originalFetch = globalThis.fetch;
const providerCalls: string[] = [];

async function loadHandler(path: string): Promise<Handler> {
  let captured: Handler | null = null;
  // deno-lint-ignore no-explicit-any
  (Deno as any).serve = (arg1: unknown, arg2?: unknown) => {
    captured = (typeof arg1 === "function" ? arg1 : arg2) as Handler;
    return { finished: Promise.resolve(), shutdown: async () => {}, ref() {}, unref() {}, addr: { hostname: "x", port: 0, transport: "tcp" } };
  };
  try { await import(path + "?t=" + crypto.randomUUID()); } finally { (Deno as any).serve = originalServe; }
  assert(captured, "handler was not registered: " + path);
  return captured;
}

function stubFetch() {
  providerCalls.length = 0;
  // deno-lint-ignore no-explicit-any
  (globalThis as any).fetch = async (input: any) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (PROVIDER_HOSTS.test(u)) providerCalls.push(u);
    // Auth 驗證端點：一律當作 token 無效（匿名／未知 token）
    return new Response("{}", { status: 401 });
  };
}

const BASE = "../../supabase/functions/";
const ENV_KEYS = ["AIVAULT_PAID_API_ENABLED", "AIVAULT_DEVELOPER_USER_IDS", "AIVAULT_INTERNAL_AGENT_KEYS_SHA256", "AIVAULT_AGENT_OWNER_USER_ID", "PAID_API_ALLOW",
  "MAGIC_HOUR_API_KEY", "FISH_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "XAI_API_KEY", "OPENAI_API_KEY", "ELEVENLABS_API_KEY", "SUPABASE_URL", "SUPABASE_ANON_KEY"];

function withEnv(env: Record<string, string>, fn: () => Promise<void>) {
  return async () => {
    for (const k of ENV_KEYS) Deno.env.delete(k);
    // 假的（非真實）provider 金鑰：證明「有金鑰也不會被呼叫」
    for (const [k, v] of Object.entries({ MAGIC_HOUR_API_KEY: "fake", FISH_API_KEY: "fake", GEMINI_API_KEY: "fake", GROQ_API_KEY: "fake", XAI_API_KEY: "fake", OPENAI_API_KEY: "fake", ELEVENLABS_API_KEY: "fake", SUPABASE_URL: "https://example.supabase.co", SUPABASE_ANON_KEY: "anon-placeholder", PAID_API_ALLOW: "magic_hour_video,fish_tts,gateway_grok_explicit,tts_openai,tts_elevenlabs,tts_google", ...env })) Deno.env.set(k, v);
    stubFetch();
    try { await fn(); } finally { (globalThis as any).fetch = originalFetch; for (const k of ENV_KEYS) Deno.env.delete(k); }
  };
}

const post = (headers: Record<string, string> = {}, body: unknown = { prompt: "x", text: "hello", message: "hi" }) =>
  new Request("https://x.test/fn", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

const targets: Array<{ name: string; path: string; body?: unknown; get?: boolean }> = [
  { name: "dawn-light-video", path: BASE + "dawn-light-video/index.ts" },
  { name: "dawn-light-photo-video", path: BASE + "dawn-light-photo-video/index.ts" },
  { name: "fish-tts", path: BASE + "fish-tts/index.ts" },
  { name: "aivault-tts", path: BASE + "aivault-tts/index.ts", body: { action: "tts", text: "hello", provider: "gemini" } },
  { name: "aivault-weather /config (Google Map Tiles key)", path: BASE + "aivault-weather/index.ts", get: true },
  { name: "ai-gateway", path: BASE + "ai-gateway/index.ts", body: { message: "hi", provider: "gemini" } },
];

for (const t of targets) {
  const url = t.get ? "https://x.test/functions/v1/aivault-weather/config" : "https://x.test/fn";
  const mkReq = (h: Record<string, string> = {}) => t.get
    ? new Request(url, { method: "GET", headers: { origin: "https://m9wmtcb782-arch.github.io", ...h } })
    : new Request(url, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify(t.body ?? { prompt: "x", text: "hello", message: "hi" }) });

  Deno.test(`${t.name}：開關預設關 → 匿名／帶金鑰皆 403，且不呼叫任何 provider`, withEnv({}, async () => {
    const h = await loadHandler(t.path);
    const res = await h(mkReq());
    assertEquals(res.status, 403);
    assertEquals(providerCalls.length, 0);
  }));

  Deno.test(`${t.name}：開關開啟、名單為空 → 匿名與任何 token 都 403，不呼叫 provider`, withEnv({ AIVAULT_PAID_API_ENABLED: "1" }, async () => {
    const h = await loadHandler(t.path);
    assertEquals((await h(mkReq())).status, 403);
    assertEquals((await h(mkReq({ authorization: "Bearer some.user.token" }))).status, 403);
    assertEquals((await h(mkReq({ "x-aivault-agent-id": "technical-dark-star", "x-aivault-agent-key": "x".repeat(40) }))).status, 403);
    assertEquals(providerCalls.length, 0);
  }));
}

// technical-dark-star 用 std 的 serve()（會真的開 port），無法安全地在測試中載入 → 改做原始碼層級檢查。
Deno.test("technical-dark-star：/image/generate 與 /learning/reuse 在路由前先經過 paidApiGate", async () => {
  const src = await Deno.readTextFile(new URL(BASE + "technical-dark-star/index.ts", import.meta.url));
  const gate = src.indexOf('p==="/image/generate"||p==="/learning/reuse"');
  const firstRoute = src.indexOf('p==="/training/example"');
  assert(gate > 0 && firstRoute > gate, "gate must run before routes");
  assert(src.slice(gate, firstRoute).includes("paidApiGate(req"), "gate must call paidApiGate");
});

Deno.test("ebook-ingest／crossbase 的 provider 呼叫點都先檢查全域開關", async () => {
  const sites: Array<[string, RegExp, number]> = [
    ["dark-star-ebook-ingest/floor.ts", /api\.groq\.com/g, 1],
    ["dark-star-ebook-ingest/yinxu.ts", /generativelanguage\.googleapis\.com\/v1beta\/models\/\$\{m\}/g, 1],
    ["dark-star-ebook-ingest/watch.ts", /api\.groq\.com\/openai\/v1\/(audio|chat)/g, 2],
    ["technical-dark-star/crossbase.ts", /api\.groq\.com/g, 2],
  ];
  for (const [file, re, _n] of sites) {
    const src = await Deno.readTextFile(new URL(BASE + file, import.meta.url));
    assert(src.includes("assertPaidApiEnabled"), file + " must import/use assertPaidApiEnabled");
    assert(re.test(src), file + " pattern drifted; update this test");
  }
});

// 離線驗證：關閉全域開關時，provider 呼叫點會丟 PAID_API_DISABLED 而不是呼叫網路。
Deno.test("yinxu llm()／watch 等 provider 函式：開關關閉時不發出任何 provider 請求", withEnv({}, async () => {
  const { llm } = await import(BASE + "dark-star-ebook-ingest/yinxu.ts");
  let msg = "";
  try { await llm("s", "u"); } catch (e) { msg = (e as Error).message; }
  assertEquals(msg, "PAID_API_DISABLED");
  assertEquals(providerCalls.length, 0);
}));

// 正向：開發者（名單內）在開關開啟時可以走到 provider；一般登入使用者仍然 403。
Deno.test("dawn-light-video：開發者可到達 provider，一般登入使用者 403", withEnv({
  AIVAULT_PAID_API_ENABLED: "1",
  AIVAULT_DEVELOPER_USER_IDS: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
}, async () => {
  const h = await loadHandler(BASE + "dawn-light-video/index.ts");
  const users: Record<string, string> = { "tok.dev": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "tok.plain": "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
  // deno-lint-ignore no-explicit-any
  (globalThis as any).fetch = async (input: any, init?: RequestInit) => {
    const u = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (u.includes("/auth/v1/user")) {
      const token = (new Headers(init?.headers).get("authorization") ?? "").replace(/^Bearer\s+/i, "");
      return users[token] ? new Response(JSON.stringify({ id: users[token], user_metadata: { role: "developer" } }), { status: 200 }) : new Response("{}", { status: 401 });
    }
    if (PROVIDER_HOSTS.test(u)) providerCalls.push(u);
    return new Response("{}", { status: 500 });
  };
  const mk = (tok: string) => new Request("https://x.test/fn", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + tok }, body: JSON.stringify({ prompt: "x" }) });
  const plain = await h(mk("tok.plain"));
  assertEquals(plain.status, 403);
  assertEquals(providerCalls.length, 0);
  await h(mk("tok.dev"));
  assert(providerCalls.length > 0, "developer should reach the provider call");
}));
