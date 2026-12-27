// 📞 AIVAULT 電話秘書 — 跨裝置雲端建檔路由（模組化掛載於 darkstar-phone-line-notify，不新增 Edge Function）
// 純零依賴 ESM，Node 與 Deno 皆可執行。資料庫尚未部署：NOT VERIFIED。paid_fallback: false。

export const PAID_FALLBACK = false;
export const INTAKE_STORAGE_STATUS = "NOT VERIFIED";
export const DEFAULT_INTAKE_RATE_LIMIT = Object.freeze({ maxRequests: 10, windowMs: 10 * 60 * 1000 });
export const INTAKE_REPLY_PREFERENCES = Object.freeze(["email", "phone", "line", "none"]);
export const MARK_REPLIED_STATUSES = Object.freeze(["draft_ready", "sent_confirmed", "needs_founder_review"]);
export const INTAKE_MAX_BODY_BYTES = 16 * 1024;

const LIMITS = Object.freeze({
  callerName: 120,
  callerPhone: 40,
  callerEmail: 254,
  message: 4000,
  needs: 2000,
  issueToResolve: 2000,
  sourceChannel: 40,
  sourceCallId: 80,
  taipeiTimestamp: 20,
  darkstarReplySubject: 200,
  darkstarReplyBody: 8000,
  escalationReason: 500,
});

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}"),
  new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["github", "_pat_"].join("") + "[0-9A-Za-z_]{8,}"),
  new RegExp(["xo", "x"].join("") + "[abp]-" + "[0-9A-Za-z-]{8,}"),
  new RegExp(["Bea", "rer"].join("") + "\\s+\\S+"),
  new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*"),
  new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z_-]{6,}"),
  new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
  /(smtp[_ -]?(?:pass(?:word)?|pwd)|password|passwd|密碼|應用程式密碼)\s*[:=：]\s*\S+/i,
];
const SECRET_KEY_NAMES = /(password|passwd|secret|token|api[_-]?key|apikey|private[_-]?key|credential|smtp)/i;

export function containsSecretPattern(value) {
  let s = "";
  try {
    s = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  return Boolean(s) && SECRET_PATTERNS.some((re) => re.test(s));
}

function hasSecretKeyName(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return false;
  if (Array.isArray(obj)) return obj.some((v) => hasSecretKeyName(v, depth + 1));
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEY_NAMES.test(k) && v !== undefined && v !== null && v !== "" && v !== false) return true;
    if (hasSecretKeyName(v, depth + 1)) return true;
  }
  return false;
}

export function isValidIntakeEmail(value) {
  if (typeof value !== "string") return false;
  const s = value.trim().toLowerCase();
  return Boolean(s) && s.length <= 254 && !s.includes("..") && EMAIL_RE.test(s);
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a ?? ""));
  const y = enc.encode(String(b ?? ""));
  let diff = x.length ^ y.length;
  const len = Math.max(x.length, y.length);
  for (let i = 0; i < len; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0 && x.length > 0;
}

function envStr(env, key) {
  const v = env && typeof env[key] === "string" ? env[key].trim() : "";
  return v;
}

function str(v) {
  return typeof v === "string" ? v.trim() : v == null ? "" : typeof v === "number" ? String(v) : "";
}

export function createMemoryRateLimiter(options = {}) {
  const maxRequests = Number(options.maxRequests) > 0 ? Number(options.maxRequests) : DEFAULT_INTAKE_RATE_LIMIT.maxRequests;
  const windowMs = Number(options.windowMs) > 0 ? Number(options.windowMs) : DEFAULT_INTAKE_RATE_LIMIT.windowMs;
  const buckets = new Map();
  return {
    check(key, now = Date.now()) {
      const k = String(key || "unknown");
      const hits = (buckets.get(k) || []).filter((t) => now - t < windowMs);
      if (hits.length >= maxRequests) {
        buckets.set(k, hits);
        return { allowed: false, remaining: 0, retryAfterMs: windowMs - (now - hits[0]) };
      }
      hits.push(now);
      buckets.set(k, hits);
      return { allowed: true, remaining: maxRequests - hits.length };
    },
  };
}

const defaultRateLimiter = createMemoryRateLimiter();

function clientKey(req) {
  const xff = req.headers.get("x-forwarded-for") || "";
  const first = xff.split(",")[0].trim();
  return first || (req.headers.get("cf-connecting-ip") || "").trim() || (req.headers.get("x-real-ip") || "").trim() || "anonymous-caller";
}

function checkRunnerAuth(req, env) {
  const expected = envStr(env, "DARKSTAR_RUNNER_TOKEN");
  if (!expected) return { ok: false, status: 503, code: "RUNNER_AUTH_NOT_CONFIGURED" };
  const given = (req.headers.get("x-darkstar-runner-token") || "").trim();
  if (!given || !timingSafeEqual(given, expected)) return { ok: false, status: 401, code: "UNAUTHORIZED" };
  return { ok: true };
}

function repoOf(deps) {
  const repo = deps && deps.intakeRepo;
  return repo && typeof repo === "object" ? repo : null;
}

async function readJson(req) {
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > INTAKE_MAX_BODY_BYTES) return { error: "BODY_TOO_LARGE" };
  try {
    const parsed = JSON.parse(raw || "");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "INVALID_PAYLOAD" };
    return { body: parsed };
  } catch {
    return { error: "INVALID_JSON" };
  }
}

function storageNotConfigured(json, req) {
  return json(req, 503, {
    ok: false,
    code: "STORAGE_NOT_CONFIGURED",
    status: INTAKE_STORAGE_STATUS,
    message: "跨裝置雲端資料庫尚未部署（NOT VERIFIED），未寫入任何資料",
  });
}

const ALLOWED_INTAKE_FIELDS = new Set([
  "callerName", "callerPhone", "callerEmail", "message", "needs", "issueToResolve", "replyPreference",
  "sourceChannel", "sourceCallId", "taipeiTimestamp", "category", "needsImmediateCallback", "isDemo",
  "website", "hpField",
]);

export function normalizeIntakePayload(body) {
  const src = body && typeof body === "object" ? body : {};
  const honeypot = [src.website, src.hpField].some((v) => typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null && v !== false);
  if (honeypot) return { ok: false, code: "HONEYPOT_TRIGGERED", message: "偵測到自動化提交，已拒絕。" };
  if (containsSecretPattern(src) || hasSecretKeyName(src)) return { ok: false, code: "SECRET_CONTENT_REJECTED", message: "內容含有疑似密鑰或密碼，已拒絕。" };
  const out = {};
  for (const [k, max] of Object.entries(LIMITS)) {
    if (!(k in src) || k.startsWith("darkstar") || k === "escalationReason") continue;
    const v = str(src[k]);
    if (v.length > max) return { ok: false, code: "FIELD_TOO_LONG", field: k, message: k + " 超過 " + max + " 字上限。" };
    out[k] = v;
  }
  const email = (out.callerEmail || "").toLowerCase();
  if (email && !isValidIntakeEmail(email)) return { ok: false, code: "INVALID_EMAIL", message: "callerEmail 格式不正確。" };
  out.callerEmail = email;
  const pref = str(src.replyPreference);
  if (pref && !INTAKE_REPLY_PREFERENCES.includes(pref)) return { ok: false, code: "INVALID_REPLY_PREFERENCE", message: "replyPreference 不在允許清單。" };
  out.replyPreference = pref || (email ? "email" : "none");
  if (!out.sourceCallId) return { ok: false, code: "MISSING_SOURCE_CALL_ID", message: "缺少 sourceCallId。" };
  if (!/^[A-Za-z0-9_.:-]+$/.test(out.sourceCallId)) return { ok: false, code: "INVALID_SOURCE_CALL_ID", message: "sourceCallId 格式不正確。" };
  if (!out.message && !out.needs && !out.issueToResolve) return { ok: false, code: "EMPTY_INTAKE", message: "留言內容、需求與需要解決的事情不可全部空白。" };
  out.sourceChannel = out.sourceChannel || "line_web";
  if (!/^[a-z0-9_-]{1,40}$/i.test(out.sourceChannel)) return { ok: false, code: "INVALID_SOURCE_CHANNEL" };
  const category = str(src.category);
  out.category = ["urgent", "cooperation", "work", "personal", "spam_sales"].includes(category) ? category : "personal";
  out.needsImmediateCallback = src.needsImmediateCallback === true;
  out.isDemo = src.isDemo === true;
  out.replyMode = "email_only";
  out.emailReplyStatus = email && out.replyPreference === "email" ? "pending_darkstar" : "not_requested";
  const strippedFields = Object.keys(src).filter((k) => !ALLOWED_INTAKE_FIELDS.has(k));
  return { ok: true, record: out, strippedFields };
}

async function handleCreateIntake(req, env, deps, json) {
  const parsed = await readJson(req);
  if (parsed.error) return json(req, parsed.error === "BODY_TOO_LARGE" ? 413 : 400, { ok: false, code: parsed.error });
  const body = parsed.body;
  const honeypot = [body.website, body.hpField].some((v) => (typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null && v !== false));
  if (honeypot) return json(req, 400, { ok: false, code: "HONEYPOT_TRIGGERED", message: "偵測到自動化提交，已拒絕。" });
  const limiter = deps.intakeRateLimiter && typeof deps.intakeRateLimiter.check === "function" ? deps.intakeRateLimiter : defaultRateLimiter;
  const nowMs = typeof deps.nowMs === "function" ? deps.nowMs() : Date.now();
  const rl = await limiter.check(clientKey(req), nowMs);
  if (!rl || rl.allowed === false) {
    return json(req, 429, { ok: false, code: "RATE_LIMITED", message: "提交次數過多，請稍後再試。", retryAfterMs: rl && rl.retryAfterMs ? rl.retryAfterMs : undefined });
  }
  const norm = normalizeIntakePayload(body);
  if (!norm.ok) return json(req, 400, { ok: false, code: norm.code, message: norm.message, field: norm.field });
  const repo = repoOf(deps);
  if (!repo || typeof repo.createIntake !== "function") return storageNotConfigured(json, req);
  let saved;
  try {
    saved = await repo.createIntake(norm.record);
  } catch {
    return json(req, 502, { ok: false, code: "STORAGE_WRITE_FAILED", status: INTAKE_STORAGE_STATUS, message: "雲端資料庫寫入失敗，未確認儲存。" });
  }
  if (!saved || saved.ok === false) return json(req, 502, { ok: false, code: "STORAGE_WRITE_FAILED", status: INTAKE_STORAGE_STATUS });
  return json(req, 200, {
    ok: true,
    stored: true,
    id: typeof saved.id === "string" ? saved.id : undefined,
    emailReplyStatus: norm.record.emailReplyStatus,
    strippedFields: norm.strippedFields,
  });
}

async function handlePending(req, env, deps, json) {
  const auth = checkRunnerAuth(req, env);
  if (!auth.ok) return json(req, auth.status, { ok: false, code: auth.code });
  const repo = repoOf(deps);
  if (!repo || typeof repo.listPendingEmailReplies !== "function") return storageNotConfigured(json, req);
  const url = new URL(req.url);
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(Math.floor(limitRaw), 100) : 20;
  let items;
  try {
    items = await repo.listPendingEmailReplies({ limit });
  } catch {
    return json(req, 502, { ok: false, code: "STORAGE_READ_FAILED", status: INTAKE_STORAGE_STATUS });
  }
  const list = Array.isArray(items) ? items.slice(0, limit) : [];
  return json(req, 200, { ok: true, items: list, count: list.length });
}

async function handleMarkReplied(req, env, deps, json, id) {
  const auth = checkRunnerAuth(req, env);
  if (!auth.ok) return json(req, auth.status, { ok: false, code: auth.code });
  if (!id || !/^[A-Za-z0-9_.:-]{1,80}$/.test(id)) return json(req, 400, { ok: false, code: "INVALID_ID" });
  const parsed = await readJson(req);
  if (parsed.error) return json(req, parsed.error === "BODY_TOO_LARGE" ? 413 : 400, { ok: false, code: parsed.error });
  const body = parsed.body;
  if (containsSecretPattern(body) || hasSecretKeyName(body)) return json(req, 400, { ok: false, code: "SECRET_CONTENT_REJECTED" });
  const status = str(body.status || body.emailReplyStatus);
  if (!MARK_REPLIED_STATUSES.includes(status)) return json(req, 400, { ok: false, code: "INVALID_STATUS", allowed: [...MARK_REPLIED_STATUSES] });
  const update = { status };
  for (const k of ["darkstarReplySubject", "darkstarReplyBody", "escalationReason"]) {
    const v = str(body[k]);
    if (v.length > LIMITS[k]) return json(req, 400, { ok: false, code: "FIELD_TOO_LONG", field: k });
    update[k] = v;
  }
  if (status === "needs_founder_review" && !update.escalationReason) return json(req, 400, { ok: false, code: "MISSING_ESCALATION_REASON" });
  const repo = repoOf(deps);
  if (!repo || typeof repo.markReplied !== "function") return storageNotConfigured(json, req);
  let result;
  try {
    result = await repo.markReplied(id, update);
  } catch {
    return json(req, 502, { ok: false, code: "STORAGE_WRITE_FAILED", status: INTAKE_STORAGE_STATUS });
  }
  if (!result || result.ok === false) {
    const notFound = result && result.code === "NOT_FOUND";
    return json(req, notFound ? 404 : 502, { ok: false, code: notFound ? "NOT_FOUND" : "STORAGE_WRITE_FAILED" });
  }
  return json(req, 200, { ok: true, id, status, liveSmtpStatus: "NOT VERIFIED" });
}

/**
 * 若請求屬於 intake 路由則處理並回傳 Response，否則回傳 null 交回既有路由。
 */
export async function handleIntakeRoute(req, env, deps, json) {
  const path = new URL(req.url).pathname.replace(/\/+$/, "");
  const d = deps && typeof deps === "object" ? deps : {};
  const e = env && typeof env === "object" ? env : {};
  if (path.endsWith("/intake/pending")) {
    if (req.method !== "GET") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
    return handlePending(req, e, d, json);
  }
  const m = path.match(/\/intake\/([^/]+)\/mark-replied$/);
  if (m) {
    if (req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED" });
    let id = m[1];
    try {
      id = decodeURIComponent(id);
    } catch {
      return json(req, 400, { ok: false, code: "INVALID_ID" });
    }
    return handleMarkReplied(req, e, d, json, id);
  }
  if (path.endsWith("/intake")) {
    if (req.method !== "POST") return json(req, 405, { ok: false, code: "METHOD_NOT_ALLOWED", message: "請使用 POST。" });
    return handleCreateIntake(req, e, d, json);
  }
  return null;
}

export function createMemoryIntakeRepo() {
  const rows = new Map();
  let seq = 0;
  return {
    rows,
    async createIntake(record) {
      const existing = [...rows.values()].find((r) => r.sourceCallId === record.sourceCallId);
      const id = existing ? existing.id : "intake_" + ++seq;
      rows.set(id, { ...(existing || {}), ...record, id });
      return { ok: true, id };
    },
    async listPendingEmailReplies({ limit } = {}) {
      return [...rows.values()].filter((r) => r.emailReplyStatus === "pending_darkstar").slice(0, limit || 20);
    },
    async markReplied(id, update) {
      const row = rows.get(id);
      if (!row) return { ok: false, code: "NOT_FOUND" };
      rows.set(id, { ...row, emailReplyStatus: update.status, darkstarReplySubject: update.darkstarReplySubject, darkstarReplyBody: update.darkstarReplyBody, escalationReason: update.escalationReason });
      return { ok: true };
    },
  };
}
