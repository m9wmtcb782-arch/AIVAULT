// LINE webhook relay — 升級版處理器（純零依賴 ESM，Node 與 Deno 皆可測試）
// 保留既有已部署合約：POST / 驗 X-Line-Signature 後寫入 line_inbox 並回 200 "{}"；
// /pull 以 x-relay-secret 比對 RELAY_POLL_SECRET，回傳 { events } 並標記 consumed_at。
// 新增：免費 Reply API 即時回覆、電話秘書雲端建檔路由、GET /voice-ws 語音中繼。
// 尚未部署：NOT VERIFIED。paid_fallback: false。所有密鑰只從 env 讀取，絕不記錄。

import { handleIntakeRoute } from "../darkstar-phone-line-notify/intake-handler.mjs";
import { buildLineReplyMessage, sendLineReply } from "./reply-engine.mjs";
import { createSupabaseIntakeRepo, createLineInboxRepo } from "./supabase-intake-repo.mjs";
import { handleVoiceWsRequest } from "./voice-ws-handler.mjs";
import { processLineEmailMemory } from "./line-email-memory.mjs";
import { dispatchDarkstarRunner, shouldDispatchRunner } from "./runner-dispatch.mjs";
import { createLineEmailMemoryRepo } from "./supabase-intake-repo.mjs";

export const PAID_FALLBACK = false;
export const RELAY_STATUS = "NOT VERIFIED";
export const MAX_WEBHOOK_BODY_CHARS = 65536;

const enc = new TextEncoder();

function envStr(env, key) {
  const v = env && typeof env[key] === "string" ? env[key].trim() : "";
  return v;
}

export function timingSafeEqual(a, b) {
  const x = enc.encode(String(a ?? ""));
  const y = enc.encode(String(b ?? ""));
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0 && x.length > 0;
}

export async function computeLineSignature(secret, body) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  let bin = "";
  for (let i = 0; i < mac.length; i++) bin += String.fromCharCode(mac[i]);
  return btoa(bin);
}

export function resolveCorsOrigin(origin) {
  const o = typeof origin === "string" ? origin : "";
  if (o === "https://m9wmtcb782-arch.github.io") return o;
  if (/^http:\/\/localhost(:\d+)?$/.test(o) || /^http:\/\/127\.0\.0\.1(:\d+)?$/.test(o)) return o;
  return "";
}

export function corsHeaders(req) {
  const allow = resolveCorsOrigin(req.headers.get("origin") || "");
  const h = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Line-Signature, x-relay-secret, X-Darkstar-Runner-Token, X-Phone-Secretary-Secret",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (allow) h["Access-Control-Allow-Origin"] = allow;
  return h;
}

function withCors(req, res) {
  const headers = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders(req))) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

function plain(status, body = "", type = "application/json") {
  return new Response(body, { status, headers: body ? { "content-type": type } : undefined });
}

function jsonResponse(status, obj) {
  return new Response(JSON.stringify({ ...obj, paid_fallback: false }), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
}

function resolveRepos(env, deps) {
  const fetchImpl = typeof deps.fetchImpl === "function" ? deps.fetchImpl : globalThis.fetch;
  const supabaseUrl = envStr(env, "SUPABASE_URL");
  const serviceRoleKey = envStr(env, "SUPABASE_SERVICE_ROLE_KEY");
  const lineInboxRepo = deps.lineInboxRepo || createLineInboxRepo({ supabaseUrl, serviceRoleKey, fetchImpl });
  const intakeRepo =
    deps.intakeRepo ||
    createSupabaseIntakeRepo({ supabaseUrl, serviceRoleKey, ownerUserId: envStr(env, "FOUNDER_OWNER_USER_ID"), fetchImpl });
  return { fetchImpl, lineInboxRepo, intakeRepo };
}

async function triggerRunner(env, deps, fetchImpl) {
  try {
    const run = typeof deps.dispatchRunner === "function" ? deps.dispatchRunner : dispatchDarkstarRunner;
    await run({ env, fetchImpl, logger: deps.logger });
  } catch {
    // 觸發失敗不影響回應，30 分鐘排程會接手
  }
}

async function handleWebhook(req, env, deps) {
  if (req.method !== "POST") return plain(404);
  const secret = envStr(env, "LINE_CHANNEL_SECRET");
  const body = await req.text();
  if (body.length > MAX_WEBHOOK_BODY_CHARS) return plain(413);
  const sig = req.headers.get("x-line-signature");
  if (!secret) return plain(401); // 與既有合約一致：驗證失敗回 401
  if (!(await validSignature(body, sig, secret))) return plain(401);

  const { fetchImpl, lineInboxRepo } = resolveRepos(env, deps);
  if (!lineInboxRepo || typeof lineInboxRepo.insertInboxEvent !== "function") return plain(500);
  let inboxId;
  try {
    const inserted = await lineInboxRepo.insertInboxEvent({ signature: sig, raw_body: body });
    if (!inserted || inserted.ok === false) return plain(500);
    inboxId = inserted.id;
  } catch {
    return plain(500);
  }

  // 24/7 免費即時回覆（Reply API）。任何失敗都不影響既有 200 回應。
  let parsed = null;
  try {
    parsed = JSON.parse(body || "{}");
  } catch {
    parsed = null;
  }
  const events = parsed && Array.isArray(parsed.events) ? parsed.events : [];
  const accessToken = envStr(env, "LINE_CHANNEL_ACCESS_TOKEN");
  let repliedAll = events.length > 0;
  let attempted = 0;
  for (const ev of events) {
    if (!ev || ev.type !== "message" || !ev.message || ev.message.type !== "text" || !ev.replyToken) {
      repliedAll = false;
      continue;
    }
    attempted++;
    const userId = ev.source && typeof ev.source.userId === "string" ? ev.source.userId : "";
    try {
      const reply = await buildLineReplyMessage({ text: ev.message.text, userId, env, fetchImpl, timeoutMs: deps.geminiTimeoutMs });
      let replyText = reply.text;
      try {
        const { intakeRepo } = resolveRepos(env, deps);
        const memoryRepo =
          deps.memoryRepo ||
          createLineEmailMemoryRepo({
            supabaseUrl: envStr(env, "SUPABASE_URL"),
            serviceRoleKey: envStr(env, "SUPABASE_SERVICE_ROLE_KEY"),
            ownerUserId: envStr(env, "FOUNDER_OWNER_USER_ID"),
            fetchImpl,
          });
        const mem = await processLineEmailMemory({
          text: ev.message.text,
          lineUserId: userId,
          messageId: ev.message.id,
          ownerUserId: envStr(env, "FOUNDER_OWNER_USER_ID"),
          intakeRepo,
          memoryRepo,
        });
        if (mem.note) replyText = replyText + "\n\n" + mem.note;
        if (mem.queued) await triggerRunner(env, deps, fetchImpl);
      } catch {
        // 信箱記憶失敗不影響回覆
      }
      const sent = await sendLineReply({ replyToken: ev.replyToken, text: replyText, accessToken, fetchImpl });
      if (!sent.ok) repliedAll = false;
    } catch {
      repliedAll = false;
    }
  }
  if (attempted > 0 && repliedAll && inboxId !== undefined && typeof lineInboxRepo.markConsumed === "function") {
    try {
      await lineInboxRepo.markConsumed(inboxId);
    } catch {
      // 標記失敗不影響回應
    }
  }
  return new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
}

async function validSignature(body, sig, secret) {
  if (!sig) return false;
  const expected = await computeLineSignature(secret, body);
  return timingSafeEqual(sig, expected);
}

async function handlePull(req, env, deps) {
  const want = envStr(env, "RELAY_POLL_SECRET") || envStr(env, "LINE_RELAY_SECRET") || envStr(env, "RELAY_SECRET");
  const got = req.headers.get("x-relay-secret") || "";
  if (!want || !timingSafeEqual(got, want)) return plain(401);
  const { lineInboxRepo } = resolveRepos(env, deps);
  if (!lineInboxRepo || typeof lineInboxRepo.pullUnconsumed !== "function") return plain(500);
  try {
    const r = await lineInboxRepo.pullUnconsumed({ limit: 20 });
    if (!r || r.ok === false) return plain(500);
    return new Response(JSON.stringify({ events: r.rows || [] }), { headers: { "content-type": "application/json" } });
  } catch {
    return plain(500);
  }
}

export async function handleLineWebhookRelayRequest(req, env = {}, deps = {}) {
  const d = deps && typeof deps === "object" ? deps : {};
  const e = env && typeof env === "object" ? env : {};
  try {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    if (path.endsWith("/voice-ws")) return handleVoiceWsRequest(req, e, d);
    if (path.endsWith("/pull")) return await handlePull(req, e, d);
    if (path.includes("/intake")) {
      const { intakeRepo } = resolveRepos(e, d);
      const res = await handleIntakeRoute(req, e, { ...d, intakeRepo: intakeRepo || undefined }, (_r, status, obj) => jsonResponse(status, obj));
      if (res && path.endsWith("/intake") && req.method === "POST" && res.status >= 200 && res.status < 300) {
        try {
          const data = await res.clone().json();
          // 後端只在 callerEmail 存在且 replyPreference === "email" 時才標記 pending_darkstar
          if (data && data.ok && data.stored && shouldDispatchRunner({ emailReplyStatus: data.emailReplyStatus, replyPreference: "email" })) {
            await triggerRunner(e, d, typeof d.fetchImpl === "function" ? d.fetchImpl : globalThis.fetch);
          }
        } catch {
          // 觸發判斷失敗不影響回應
        }
      }
      if (res) return withCors(req, res);
      return withCors(req, jsonResponse(404, { ok: false, code: "NOT_FOUND" }));
    }
    if (path.endsWith("/line-webhook-relay") || path.endsWith("/webhook")) return await handleWebhook(req, e, d);
    return plain(404);
  } catch {
    return plain(500);
  }
}

export default handleLineWebhookRelayRequest;
