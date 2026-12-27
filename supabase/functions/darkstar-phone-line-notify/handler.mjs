import { handleIntakeRoute } from "./intake-handler.mjs";
// AIVAULT 電話秘書 — LINE @799exfwh 新留言推播後端核心（$0 免費額度）
// 零依賴純 ESM，同時可在 Node.js（node --test）與 Deno（Edge Function / Deno Deploy）執行。
// 可獨立由 index.ts 以 Deno.serve 啟動，也可掛載到既有 Edge Function 的子路由。
// 密鑰只從 env 讀取，絕不寫死、絕不出現在回應或紀錄中。

export const PAID_FALLBACK = false;
export const DEFAULT_MONTHLY_FREE_CAP = 180;
export const MAX_TEXT_LENGTH = 1000;
export const LINE_PUSH_ENDPOINT = "https://api.line.me/v2/bot/message/push";
export const LINE_REPLY_ENDPOINT = "https://api.line.me/v2/bot/message/reply";
export const LINE_USER_ID_REGEX = /^U[0-9a-fA-F]{32}$/;
export const SEND_LINE_USER_MAX_LENGTH = MAX_TEXT_LENGTH;
const BINDING_COMMAND_RE = /^(綁定|我的id)$/i;
export const LINE_OFFICIAL_ACCOUNT = "@799exfwh";
export const BACKEND_STATUS = "NOT VERIFIED";

export const ALLOWED_PAYLOAD_FIELDS = Object.freeze([
  "callerName",
  "contactInfo",
  "taipeiTimestamp",
  "durationSeconds",
  "category",
  "categoryLabelZh",
  "needsImmediateCallback",
  "summary",
  "darkstarAssessment",
  "managementUrl",
  "isDemo",
  "testPush",
]);

const CATEGORIES = ["urgent", "cooperation", "work", "personal", "spam_sales"];
const CATEGORY_LABELS = { urgent: "緊急", cooperation: "合作", work: "工作", personal: "個人", spam_sales: "推銷詐騙" };
const MAX_BODY_BYTES = 16 * 1024;

const ALLOWED_ORIGINS = Object.freeze([
  "https://m9wmtcb782-arch.github.io",
  "http://localhost",
  "http://127.0.0.1",
]);

// ---------- secret patterns（以片段組合，避免原始碼出現完整樣式） ----------
const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}"),
  new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["github", "_pat_"].join("") + "[0-9A-Za-z_]{8,}"),
  new RegExp(["xo", "x"].join("") + "[abp]-[0-9A-Za-z-]{8,}"),
  new RegExp(["Bea", "rer"].join("") + "\\s+[0-9A-Za-z._~+/=-]{12,}"),
  new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*PRIVATE KEY"),
  new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z_-]{6,}"),
  new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
  /(password|passwd|api[_-]?key|channel[_-]?secret|access[_-]?token)\s*[:=]\s*\S{4,}/i,
];

export function containsSecretPattern(value) {
  let s = "";
  try {
    s = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  if (!s) return false;
  return SECRET_PATTERNS.some((re) => re.test(s));
}

export function scrubSecrets(value, env = {}) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  for (const re of SECRET_PATTERNS) {
    s = s.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), "[已移除敏感字串]");
  }
  for (const k of ["LINE_CHANNEL_ACCESS_TOKEN", "LINE_CHANNEL_SECRET", "PHONE_SECRETARY_SHARED_SECRET"]) {
    const v = env && typeof env[k] === "string" ? env[k] : "";
    if (v && v.length >= 4) s = s.split(v).join("[已移除敏感字串]");
  }
  return s;
}

// ---------- helpers ----------
const encoder = new TextEncoder();

export function timingSafeEqual(a, b) {
  const x = encoder.encode(String(a ?? ""));
  const y = encoder.encode(String(b ?? ""));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

function toBase64(bytes) {
  let bin = "";
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin);
}

export async function computeLineSignature(channelSecret, rawBody) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(String(channelSecret)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const data = typeof rawBody === "string" ? encoder.encode(rawBody) : rawBody;
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return toBase64(sig);
}

export function taipeiMonthKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit" }).formatToParts(date);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
  return get("year") + "-" + get("month");
}

export function formatTaipeiTimestamp(input) {
  if (input === null || input === undefined || input === "") return "時間未提供";
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return "時間未提供";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return get("year") + "/" + get("month") + "/" + get("day") + " " + hour + ":" + get("minute");
}

export function maskUserId(userId) {
  const s = typeof userId === "string" ? userId : "";
  if (!s) return "";
  if (s.length <= 8) return s.slice(0, 1) + "****";
  return s.slice(0, 5) + "…" + s.slice(-4);
}

export function createMemoryMonthlyCounter() {
  const counts = new Map();
  return {
    async getMonthlyCount(monthKey) {
      return counts.get(monthKey) || 0;
    },
    async incrementMonthlyCount(monthKey) {
      const next = (counts.get(monthKey) || 0) + 1;
      counts.set(monthKey, next);
      return next;
    },
  };
}

const defaultCounter = createMemoryMonthlyCounter();

function corsHeaders(req) {
  const origin = req.headers.get("origin") || "";
  let allow = ALLOWED_ORIGINS[0];
  if (ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) allow = origin;
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, x-phone-secretary-secret, x-line-signature, apikey, x-darkstar-runner-token",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

function json(req, status, body) {
  return new Response(JSON.stringify({ ...body, paid_fallback: false }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...corsHeaders(req) },
  });
}

function envStr(env, key) {
  const v = env && typeof env[key] === "string" ? env[key].trim() : "";
  return v;
}

function clip(v, max) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  return s.length > max ? s.slice(0, Math.max(0, max - 1)) + "…" : s;
}

function safeUrl(v) {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 500) return "";
  if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
  return "";
}

// ---------- payload ----------
export function sanitizeNotifyPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, code: "INVALID_PAYLOAD", message: "請求內容必須是 JSON 物件。" };
  }
  const picked = {};
  const strippedFields = [];
  for (const [k, v] of Object.entries(input)) {
    if (ALLOWED_PAYLOAD_FIELDS.includes(k)) picked[k] = v;
    else strippedFields.push(k);
  }
  if (containsSecretPattern(picked) || strippedFields.some((k) => /(password|passwd|secret|token|api[_-]?key)/i.test(k))) {
    return { ok: false, code: "SECRET_REJECTED", message: "請求內容含有疑似密鑰或權杖，已拒絕。" };
  }
  const category = CATEGORIES.includes(picked.category) ? picked.category : "work";
  const duration = Number(picked.durationSeconds);
  const ts = typeof picked.taipeiTimestamp === "string" && /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(picked.taipeiTimestamp.trim())
    ? picked.taipeiTimestamp.trim()
    : "";
  const payload = {
    callerName: clip(picked.callerName, 80) || "未提供",
    contactInfo: clip(picked.contactInfo, 120) || "未提供",
    taipeiTimestamp: ts,
    durationSeconds: Number.isFinite(duration) && duration >= 0 ? Math.min(Math.round(duration), 24 * 3600) : 0,
    category,
    categoryLabelZh: clip(picked.categoryLabelZh, 20) || CATEGORY_LABELS[category],
    needsImmediateCallback: picked.needsImmediateCallback === true,
    summary: clip(picked.summary, MAX_TEXT_LENGTH),
    darkstarAssessment: clip(picked.darkstarAssessment, MAX_TEXT_LENGTH),
    managementUrl: safeUrl(picked.managementUrl),
    isDemo: picked.isDemo === true,
    testPush: picked.testPush === true,
  };
  return { ok: true, payload, strippedFields };
}

function durationLabel(sec) {
  const n = Math.max(0, Math.floor(Number(sec) || 0));
  return String(Math.floor(n / 60)).padStart(2, "0") + ":" + String(n % 60).padStart(2, "0");
}

export function buildLinePushBody(to, payload, env = {}) {
  const p = payload;
  const badge = p.category === "urgent" ? "緊急" : p.category === "cooperation" && p.needsImmediateCallback ? "重大合作" : p.categoryLabelZh;
  const prefix = (p.testPush ? "【測試推播】" : "") + (p.isDemo ? "【示範資料】" : "");
  const title = prefix + "📞 AIVAULT 電話秘書：新留言";
  const row = (label, value) => ({
    type: "box",
    layout: "baseline",
    spacing: "sm",
    contents: [
      { type: "text", text: label, color: "#94a3b8", size: "sm", flex: 3 },
      { type: "text", text: clip(value || "未提供", 300), wrap: true, color: "#f8fafc", size: "sm", flex: 7 },
    ],
  });
  const body = [
    row("來電者", p.callerName),
    row("聯絡方式", p.contactInfo),
    row("來電時間", (p.taipeiTimestamp || "時間未提供") + "（台北時間）"),
    row("通話時長", durationLabel(p.durationSeconds)),
    row("需求摘要", p.summary || "未提供"),
    row("暗星判斷", p.darkstarAssessment || "暗星尚未產生判斷。"),
  ];
  if (p.needsImmediateCallback) body.push({ type: "text", text: "⚠️ 需要立即通知本人回電", color: "#fca5a5", size: "sm", weight: "bold", wrap: true });
  const bubble = {
    type: "bubble",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#0f172a",
      contents: [
        { type: "text", text: title, weight: "bold", size: "md", color: "#ffffff", wrap: true },
        { type: "text", text: "類別：" + badge, size: "sm", color: badge === "緊急" ? "#fca5a5" : "#fde68a" },
      ],
    },
    body: { type: "box", layout: "vertical", spacing: "sm", backgroundColor: "#1e293b", contents: body },
  };
  if (p.managementUrl) {
    bubble.footer = {
      type: "box",
      layout: "vertical",
      contents: [{ type: "button", style: "primary", action: { type: "uri", label: "開啟電話秘書管理中心", uri: p.managementUrl } }],
    };
  }
  const lines = [
    title,
    "來電者：" + p.callerName + "（" + p.contactInfo + "）",
    "來電時間：" + (p.taipeiTimestamp || "時間未提供") + "（台北時間）｜通話時長：" + durationLabel(p.durationSeconds),
    "類別：" + badge + (p.needsImmediateCallback ? "｜需立即回電" : ""),
    "需求摘要：" + (p.summary || "未提供"),
    "暗星判斷：" + (p.darkstarAssessment || "暗星尚未產生判斷。"),
  ];
  if (p.managementUrl) lines.push("管理中心：" + p.managementUrl);
  const text = clip(lines.join("\n"), MAX_TEXT_LENGTH);
  const altText = clip(prefix + "AIVAULT 電話秘書新留言：" + p.callerName + "｜" + badge, 400);
  const out = { to, messages: [{ type: "flex", altText, contents: bubble }, { type: "text", text }] };
  return JSON.parse(scrubSecrets(JSON.stringify(out), env));
}

// ---------- auth ----------
// 失敗即拒絕（fail-closed）：
// - 未設定 PHONE_SECRETARY_SHARED_SECRET 且未注入 deps.verifyJwt → 503 AUTH_NOT_CONFIGURED。
// - 只接受 X-Phone-Secretary-Secret 與共用密鑰常數時間比對相符，
//   或 Authorization: Bearer <token> 經明確注入的 deps.verifyJwt(token) 驗證回傳 true。
// - 絕不因為 Bearer token「看起來像」JWT（格式／點號數量）就放行。
async function checkSharedAuth(req, env, deps) {
  const secret = envStr(env, "PHONE_SECRETARY_SHARED_SECRET");
  const verifier = deps && typeof deps.verifyJwt === "function" ? deps.verifyJwt : null;
  if (!secret && !verifier) return { ok: false, status: 503, code: "AUTH_NOT_CONFIGURED" };
  const header = req.headers.get("x-phone-secretary-secret") || "";
  if (secret && header && timingSafeEqual(header, secret)) return { ok: true, mode: "shared_secret" };
  if (verifier) {
    const auth = req.headers.get("authorization") || "";
    const m = auth.match(/^Bearer\s+(\S+)$/i);
    if (m) {
      try {
        if ((await verifier(m[1])) === true) return { ok: true, mode: "verified_jwt" };
      } catch {
        // 驗證器出錯一律視為未通過
      }
    }
  }
  return { ok: false, status: 401, code: "UNAUTHORIZED" };
}

function authFailure(req, auth) {
  if (auth.status === 503) {
    return json(req, 503, {
      ok: false,
      code: "AUTH_NOT_CONFIGURED",
      message: "未設定 PHONE_SECRETARY_SHARED_SECRET，已拒絕推播以保護免費額度",
    });
  }
  return json(req, 401, { ok: false, code: "UNAUTHORIZED", message: "缺少或錯誤的 X-Phone-Secretary-Secret。" });
}

// ---------- routes ----------
async function handleWebhook(req, env, deps = {}) {
  const channelSecret = envStr(env, "LINE_CHANNEL_SECRET");
  if (!channelSecret) {
    return json(req, 503, { ok: false, code: "LINE_CHANNEL_SECRET_NOT_CONFIGURED", message: "後端尚未設定 LINE Channel Secret。" });
  }
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > MAX_BODY_BYTES * 4) return json(req, 413, { ok: false, code: "BODY_TOO_LARGE" });
  const signature = req.headers.get("x-line-signature") || "";
  if (!signature) return json(req, 401, { ok: false, code: "SIGNATURE_MISSING", message: "缺少 X-Line-Signature。" });
  const expected = await computeLineSignature(channelSecret, raw);
  if (!timingSafeEqual(signature, expected)) return json(req, 401, { ok: false, code: "SIGNATURE_INVALID", message: "X-Line-Signature 驗證失敗。" });
  let body = null;
  try {
    body = JSON.parse(new TextDecoder().decode(raw) || "{}");
  } catch {
    return json(req, 400, { ok: false, code: "INVALID_JSON" });
  }
  const events = Array.isArray(body && body.events) ? body.events : [];
  const userIds = [];
  for (const ev of events) {
    const uid = ev && ev.source && typeof ev.source.userId === "string" ? ev.source.userId : "";
    if (uid && !userIds.includes(uid)) userIds.push(uid);
  }
  const replyActions = await handleBindingReplies(events, env, deps);
  const owner = envStr(env, "LINE_OWNER_USER_ID");
  const masked = userIds.map(maskUserId);
  const ownerMatched = owner ? userIds.includes(owner) : false;
  return json(req, 200, {
    replyActions,
    ok: true,
    route: "webhook",
    officialAccount: LINE_OFFICIAL_ACCOUNT,
    eventCount: events.length,
    sourceUserIdCount: userIds.length,
    ownerUserIdMasked: masked[0] || (owner ? maskUserId(owner) : ""),
    sourceUserIdsMasked: masked,
    ownerConfigured: Boolean(owner),
    ownerMatched,
    bindingHint: owner
      ? ownerMatched
        ? "此事件來源與已設定的 LINE_OWNER_USER_ID 相符。"
        : "此事件來源與已設定的 LINE_OWNER_USER_ID 不同，請確認是否為本人帳號。"
      : "尚未設定 LINE_OWNER_USER_ID。請在 LINE Developers / 後端紀錄中查看完整 userId 後，設定為 LINE_OWNER_USER_ID（此回應僅顯示遮罩值）。",
    backend_status: BACKEND_STATUS,
  });
}

async function handleNotify(req, env, deps) {
  const auth = await checkSharedAuth(req, env, deps);
  if (!auth.ok) return authFailure(req, auth);

  const rawText = await req.text();
  if (encoder.encode(rawText).byteLength > MAX_BODY_BYTES) return json(req, 413, { ok: false, code: "BODY_TOO_LARGE" });
  let parsed;
  try {
    parsed = JSON.parse(rawText || "");
  } catch {
    return json(req, 400, { ok: false, code: "INVALID_JSON", message: "請求內容不是有效的 JSON。" });
  }
  const clean = sanitizeNotifyPayload(parsed);
  if (!clean.ok) return json(req, 400, { ok: false, code: clean.code, message: clean.message });
  const payload = clean.payload;

  if (!payload.testPush && payload.category !== "urgent" && !payload.needsImmediateCallback) {
    return json(req, 200, {
      ok: true,
      skipped: true,
      reason: "NON_URGENT_QUOTA_SAVED",
      message: "非緊急且不需立即回電的留言不推播，以節省免費額度。",
      strippedFields: clean.strippedFields,
    });
  }

  const token = envStr(env, "LINE_CHANNEL_ACCESS_TOKEN");
  const owner = envStr(env, "LINE_OWNER_USER_ID");
  if (!token || !owner) {
    return json(req, 503, {
      ok: false,
      code: "LINE_NOT_CONFIGURED",
      message: "後端尚未設定 LINE_CHANNEL_ACCESS_TOKEN 或 LINE_OWNER_USER_ID，未推播。",
      missing: [!token ? "LINE_CHANNEL_ACCESS_TOKEN" : null, !owner ? "LINE_OWNER_USER_ID" : null].filter(Boolean),
    });
  }

  const counter = deps.counter && typeof deps.counter.getMonthlyCount === "function" ? deps.counter : defaultCounter;
  const now = typeof deps.now === "function" ? deps.now() : new Date();
  const monthKey = taipeiMonthKey(now);
  const capRaw = Number(envStr(env, "PHONE_SECRETARY_MONTHLY_CAP"));
  const cap = Number.isFinite(capRaw) && capRaw > 0 ? Math.min(Math.floor(capRaw), DEFAULT_MONTHLY_FREE_CAP) : DEFAULT_MONTHLY_FREE_CAP;
  const count = Number(await counter.getMonthlyCount(monthKey)) || 0;
  if (count >= cap) {
    return json(req, 429, {
      ok: false,
      blocked: true,
      code: "FREE_QUOTA_GUARD_TRIGGERED",
      message: "免費推播額度保護已觸發",
      count,
      cap,
      monthKey,
    });
  }

  const fetchImpl = typeof deps.fetchImpl === "function" ? deps.fetchImpl : globalThis.fetch;
  const lineBody = buildLinePushBody(owner, payload, env);
  let status = 0;
  try {
    const res = await fetchImpl(LINE_PUSH_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(lineBody),
    });
    status = res && typeof res.status === "number" ? res.status : 0;
  } catch (error) {
    return json(req, 502, { ok: false, code: "LINE_PUSH_FAILED", message: scrubSecrets("LINE 推播連線失敗。", env) });
  }
  if (status < 200 || status >= 300) {
    const quota = status === 429;
    return json(req, quota ? 429 : 502, {
      ok: false,
      code: quota ? "LINE_QUOTA_OR_RATE_LIMIT" : "LINE_PUSH_FAILED",
      message: quota ? "LINE 回報額度或頻率限制，未切換任何付費方案。" : "LINE 推播失敗（HTTP " + status + "）。",
      lineStatus: status,
    });
  }
  const newCount = Number(await counter.incrementMonthlyCount(monthKey)) || count + 1;
  return json(req, 200, {
    ok: true,
    pushed: true,
    testPush: payload.testPush,
    count: newCount,
    cap,
    monthKey,
    remaining: Math.max(0, cap - newCount),
    strippedFields: clean.strippedFields,
    backend_status: BACKEND_STATUS,
  });
}

async function handleStatus(req, env, deps) {
  const counter = deps.counter && typeof deps.counter.getMonthlyCount === "function" ? deps.counter : defaultCounter;
  const now = typeof deps.now === "function" ? deps.now() : new Date();
  const monthKey = taipeiMonthKey(now);
  const count = Number(await counter.getMonthlyCount(monthKey)) || 0;
  return json(req, 200, {
    ok: true,
    route: "status",
    officialAccount: LINE_OFFICIAL_ACCOUNT,
    monthKey,
    count,
    cap: DEFAULT_MONTHLY_FREE_CAP,
    lineConfigured: Boolean(envStr(env, "LINE_CHANNEL_ACCESS_TOKEN") && envStr(env, "LINE_OWNER_USER_ID")),
    sharedSecretRequired: Boolean(envStr(env, "PHONE_SECRETARY_SHARED_SECRET")),
    backend_status: BACKEND_STATUS,
  });
}

/**
 * 核心請求處理器。
 * @param {Request} req
 * @param {Record<string,string>} env 環境變數（LINE_CHANNEL_ACCESS_TOKEN / LINE_CHANNEL_SECRET / LINE_OWNER_USER_ID / PHONE_SECRETARY_SHARED_SECRET）
 * @param {{ verifyJwt?: (token: string) => boolean | Promise<boolean>, fetchImpl?: typeof fetch, counter?: { getMonthlyCount(k: string): any, incrementMonthlyCount(k: string): any }, now?: () => Date }} deps
 */

// ---------- ✉️ 信箱衛士 LINE 綁定：免費 Reply API 回覆 userId ----------
function maskForSummary(uid) {
  return maskUserId(uid);
}

async function handleBindingReplies(events, env, deps) {
  const actions = [];
  const token = envStr(env, "LINE_CHANNEL_ACCESS_TOKEN");
  const fetchImpl = deps && typeof deps.fetchImpl === "function" ? deps.fetchImpl : globalThis.fetch;
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.type !== "message" || !ev.message || ev.message.type !== "text") continue;
    const text = typeof ev.message.text === "string" ? ev.message.text.trim() : "";
    if (!BINDING_COMMAND_RE.test(text)) continue;
    const userId = ev.source && typeof ev.source.userId === "string" ? ev.source.userId : "";
    const replyToken = typeof ev.replyToken === "string" ? ev.replyToken : "";
    if (!userId || !replyToken) {
      actions.push({ command: text, status: "skipped_missing_user_or_reply_token" });
      continue;
    }
    if (!token || typeof fetchImpl !== "function") {
      actions.push({ command: text, status: "LINE_CHANNEL_ACCESS_TOKEN_NOT_CONFIGURED", userIdMasked: maskForSummary(userId) });
      continue;
    }
    const replyText =
      "您的 LINE userId：\n" + userId + "\n\n請複製上方 U 開頭代碼，貼回「✉️ 信箱衛士 → 💬 LINE 綁定與寄送」完成綁定。（此回覆使用免費 Reply API，不扣每月推播額度）";
    let status = 0;
    try {
      const res = await fetchImpl(LINE_REPLY_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
        body: JSON.stringify({ replyToken, messages: [{ type: "text", text: replyText }] }),
      });
      status = res && typeof res.status === "number" ? res.status : 0;
    } catch {
      status = 0;
    }
    actions.push({
      command: text,
      status: status >= 200 && status < 300 ? "replied" : "reply_failed",
      lineStatus: status,
      userIdMasked: maskForSummary(userId),
      api: "reply_free",
      countsTowardPushQuota: false,
    });
  }
  return actions;
}

// ---------- ✉️ 信箱衛士：人工確認後寄送至指定 LINE 用戶（與電話秘書共用 180 則/月） ----------
async function handleSendLineUser(req, env, deps) {
  const auth = await checkSharedAuth(req, env, deps);
  if (!auth.ok) return authFailure(req, auth);

  const rawText = await req.text();
  if (encoder.encode(rawText).byteLength > MAX_BODY_BYTES) return json(req, 413, { ok: false, code: "BODY_TOO_LARGE" });
  let parsed;
  try {
    parsed = JSON.parse(rawText || "");
  } catch {
    return json(req, 400, { ok: false, code: "INVALID_JSON", message: "請求內容不是有效的 JSON。" });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return json(req, 400, { ok: false, code: "INVALID_PAYLOAD", message: "請求內容必須是 JSON 物件。" });
  }
  if (parsed.manualConfirmed !== true) {
    return json(req, 400, { ok: false, code: "MANUAL_CONFIRMATION_REQUIRED", message: "必須由使用者人工確認（manualConfirmed: true）後才可寄送。" });
  }
  const lineUserId = typeof parsed.lineUserId === "string" ? parsed.lineUserId.trim() : "";
  if (!LINE_USER_ID_REGEX.test(lineUserId)) {
    return json(req, 400, { ok: false, code: "INVALID_LINE_USER_ID", message: "lineUserId 格式不正確，應為 U 開頭加 32 個十六進位字元。" });
  }
  const rawMessage = typeof parsed.message === "string" ? parsed.message : typeof parsed.text === "string" ? parsed.text : "";
  const message = rawMessage.trim();
  if (!message) return json(req, 400, { ok: false, code: "EMPTY_MESSAGE", message: "訊息內容不可空白。" });
  if (message.length > SEND_LINE_USER_MAX_LENGTH) {
    return json(req, 400, { ok: false, code: "MESSAGE_TOO_LONG", message: "訊息超過 " + SEND_LINE_USER_MAX_LENGTH + " 字上限。", maxLength: SEND_LINE_USER_MAX_LENGTH });
  }
  const secretKey = Object.keys(parsed).some((k) => /(password|passwd|secret|token|api[_-]?key)/i.test(k) && parsed[k]);
  if (containsSecretPattern(parsed) || secretKey) {
    return json(req, 400, { ok: false, code: "SECRET_REJECTED", message: "請求內容含有疑似密鑰或權杖，已拒絕。" });
  }

  const token = envStr(env, "LINE_CHANNEL_ACCESS_TOKEN");
  if (!token) {
    return json(req, 503, { ok: false, code: "LINE_NOT_CONFIGURED", message: "後端尚未設定 LINE_CHANNEL_ACCESS_TOKEN，未寄送。", missing: ["LINE_CHANNEL_ACCESS_TOKEN"] });
  }

  const counter = deps.counter && typeof deps.counter.getMonthlyCount === "function" ? deps.counter : defaultCounter;
  const now = typeof deps.now === "function" ? deps.now() : new Date();
  const monthKey = taipeiMonthKey(now);
  const capRaw = Number(envStr(env, "PHONE_SECRETARY_MONTHLY_CAP"));
  const cap = Number.isFinite(capRaw) && capRaw > 0 ? Math.min(Math.floor(capRaw), DEFAULT_MONTHLY_FREE_CAP) : DEFAULT_MONTHLY_FREE_CAP;
  const count = Number(await counter.getMonthlyCount(monthKey)) || 0;
  if (count >= cap) {
    return json(req, 429, {
      ok: false,
      blocked: true,
      code: "FREE_QUOTA_GUARD_TRIGGERED",
      message: "免費推播額度保護已觸發（與電話秘書共用 180 則/月上限）",
      count,
      cap,
      monthKey,
    });
  }

  const fetchImpl = typeof deps.fetchImpl === "function" ? deps.fetchImpl : globalThis.fetch;
  let status = 0;
  try {
    const res = await fetchImpl(LINE_PUSH_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ to: lineUserId, messages: [{ type: "text", text: scrubSecrets(message, env) }] }),
    });
    status = res && typeof res.status === "number" ? res.status : 0;
  } catch {
    return json(req, 502, { ok: false, code: "LINE_PUSH_FAILED", message: "LINE 推播連線失敗。" });
  }
  if (status < 200 || status >= 300) {
    const quota = status === 429;
    return json(req, quota ? 429 : 502, {
      ok: false,
      code: quota ? "LINE_QUOTA_OR_RATE_LIMIT" : "LINE_PUSH_FAILED",
      message: quota ? "LINE 回報額度或頻率限制，未切換任何付費方案。" : "LINE 推播失敗（HTTP " + status + "）。",
      lineStatus: status,
    });
  }
  const newCount = Number(await counter.incrementMonthlyCount(monthKey)) || count + 1;
  return json(req, 200, {
    ok: true,
    sent: true,
    route: "send-line-user",
    recipientMasked: maskUserId(lineUserId),
    count: newCount,
    cap,
    monthKey,
    remaining: Math.max(0, cap - newCount),
    backend_status: BACKEND_STATUS,
  });
}

export async function handleLineNotifyRequest(req, env = {}, deps = {}) {
  const d = deps && typeof deps === "object" ? deps : {};
  const e = env && typeof env === "object" ? env : {};
  try {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    if (path.includes("/intake")) {
      const intakeRes = await handleIntakeRoute(req, e, d, json);
      if (intakeRes) return intakeRes;
    }
    if (path.endsWith("/webhook")) {
      if (req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
      return await handleWebhook(req, e, d);
    }
    if (path.endsWith("/send-line-user")) {
      if (req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "請使用 POST。" });
      return await handleSendLineUser(req, e, d);
    }
    if (path.endsWith("/status")) {
      if (req.method !== "GET" && req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
      const auth = await checkSharedAuth(req, e, d);
      if (!auth.ok) return authFailure(req, auth);
      return await handleStatus(req, e, d);
    }
    if (req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "請使用 POST。" });
    return await handleNotify(req, e, d);
  } catch (error) {
    return json(req, 500, { ok: false, code: "INTERNAL_ERROR", message: "後端處理失敗。" });
  }
}

export default handleLineNotifyRequest;
