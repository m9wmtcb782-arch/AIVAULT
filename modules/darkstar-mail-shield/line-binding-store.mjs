// ✉️ 信箱衛士 — 聯絡人 ↔ LINE userId 綁定庫（依使用者隔離，僅存於瀏覽器本機）
// 不儲存任何 LINE Channel Access Token / Channel Secret；本模組不會自動寄送任何訊息。

export const PAID_FALLBACK = false;
export const LINE_OFFICIAL_ACCOUNT_ID = "@799exfwh";
export const LINE_ADD_FRIEND_URL = "https://line.me/R/ti/p/@799exfwh";
export const LINE_USER_ID_REGEX = /^U[0-9a-fA-F]{32}$/;
export const LINE_BINDINGS_STORAGE_PREFIX = "darkstar_mail_shield_line_bindings_v1:";
export const LINE_MESSAGE_MAX_LENGTH = 1000;
export const MAX_BINDINGS = 500;

const SECRET_KEY = /password|passwd|pwd|token|api[_-]?key|secret|credential|authorization|private[_-]?key|密碼|權杖/i;
// 以片段組合，避免原始碼本身出現完整的密鑰樣式
const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}"),
  new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["github", "_pat_"].join("") + "[0-9A-Za-z_]{8,}"),
  new RegExp(["xo", "x"].join("") + "[abp]-[0-9A-Za-z-]{8,}"),
  new RegExp(["Bea", "rer"].join("") + "\\s+\\S+"),
  new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*PRIVATE KEY"),
  new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z_-]{6,}"),
  new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
  /(password|passwd|api[_-]?key|channel[_-]?secret|access[_-]?token)\s*[:=]\s*\S{4,}/i,
];

export function isValidLineUserId(value) {
  return typeof value === "string" && LINE_USER_ID_REGEX.test(value.trim());
}

export function containsSecretPattern(value) {
  let s = "";
  try {
    s = typeof value === "string" ? value : JSON.stringify(value);
  } catch {
    s = String(value);
  }
  return Boolean(s) && SECRET_PATTERNS.some((re) => re.test(s));
}

export function scrubSecrets(value) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  for (const re of SECRET_PATTERNS) {
    s = s.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), "[已移除敏感字串]");
  }
  return s;
}

function hasSecretKey(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8) return false;
  if (Array.isArray(obj)) return obj.some((v) => hasSecretKey(v, depth + 1));
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEY.test(k) && v !== undefined && v !== null && v !== "" && v !== false) return true;
    if (hasSecretKey(v, depth + 1)) return true;
  }
  return false;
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

export function normalizeLineBindingUserId(userId) {
  if (typeof userId !== "string" || !userId.trim()) return "";
  return userId.trim().toLowerCase();
}

export function lineBindingsStorageKey(userId) {
  const u = normalizeLineBindingUserId(userId);
  if (!u) throw Object.assign(new Error("缺少使用者識別資料。"), { code: "INVALID_USER" });
  return LINE_BINDINGS_STORAGE_PREFIX + u;
}

export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

const fallbackMemory = createMemoryStorage();

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === "function" && typeof storage.setItem === "function") return storage;
  try {
    const ls = (globalThis.window && globalThis.window.localStorage) || globalThis.localStorage;
    if (ls && typeof ls.getItem === "function") return ls;
  } catch {
    // blocked storage
  }
  return fallbackMemory;
}

function text(v, max) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  return s.length > max ? s.slice(0, max) : s;
}

function newId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return "lb_" + globalThis.crypto.randomUUID();
  } catch {
    // fallback
  }
  return "lb_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}

function normalizeRecord(input, existing) {
  const src = input && typeof input === "object" ? input : {};
  const boundAt = existing && existing.boundAt ? existing.boundAt
    : src.boundAt && !Number.isNaN(new Date(src.boundAt).getTime()) ? new Date(src.boundAt).toISOString()
    : new Date().toISOString();
  const lineUserId = text(src.lineUserId, 40);
  return {
    id: text(src.id, 80) || (existing && existing.id) || newId(),
    displayName: text(src.displayName, 100),
    email: text(src.email, 254),
    lineUserId,
    note: text(src.note, 500),
    boundAt,
    boundAtTaipei: formatTaipeiTimestamp(boundAt),
  };
}

function validateRecord(rec) {
  if (!rec.displayName) return { ok: false, code: "MISSING_NAME", message: "請填寫顯示名稱。" };
  if (!isValidLineUserId(rec.lineUserId)) return { ok: false, code: "INVALID_LINE_USER_ID", message: "LINE userId 格式不正確，應為 U 開頭加 32 個十六進位字元。" };
  if (rec.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rec.email)) return { ok: false, code: "INVALID_EMAIL", message: "Email 格式不正確。" };
  if (containsSecretPattern(rec) || hasSecretKey(rec)) return { ok: false, code: "SECRET_REJECTED", message: "不可儲存密碼、權杖或 API 金鑰。" };
  return { ok: true };
}

export function createLineBindingStore(userId, storage) {
  const key = lineBindingsStorageKey(userId);
  const store = resolveStorage(storage);

  function readAll() {
    try {
      const raw = store.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.bindings) ? parsed.bindings : [];
      return arr.filter((b) => b && typeof b === "object" && isValidLineUserId(b.lineUserId)).map((b) => normalizeRecord(b, { id: b.id, boundAt: b.boundAt }));
    } catch {
      return [];
    }
  }

  function writeAll(list) {
    try {
      store.setItem(key, JSON.stringify({ version: 1, bindings: list.slice(0, MAX_BINDINGS) }));
      return true;
    } catch {
      return false;
    }
  }

  function listBindings(query) {
    const all = readAll();
    const q = typeof query === "string" ? query.trim().toLowerCase() : "";
    if (!q) return all;
    return all.filter((b) => [b.displayName, b.email, b.lineUserId, b.note].join(" ").toLowerCase().includes(q));
  }

  function getBinding(id) {
    return readAll().find((b) => b.id === id) || null;
  }

  function addBinding(record) {
    const rec = normalizeRecord({ ...(record || {}), id: undefined });
    const v = validateRecord(rec);
    if (!v.ok) return { ...v, paid_fallback: false };
    const all = readAll();
    if (all.some((b) => b.lineUserId.toLowerCase() === rec.lineUserId.toLowerCase())) {
      return { ok: false, code: "DUPLICATE_LINE_USER_ID", message: "這個 LINE userId 已經綁定過了。", paid_fallback: false };
    }
    if (all.length >= MAX_BINDINGS) return { ok: false, code: "TOO_MANY", message: "綁定數量已達上限。", paid_fallback: false };
    const saved = writeAll([...all, rec]);
    return { ok: saved, code: saved ? "SAVED" : "STORAGE_WRITE_FAILED", binding: rec, paid_fallback: false };
  }

  function updateBinding(id, patch) {
    const all = readAll();
    const idx = all.findIndex((b) => b.id === id);
    if (idx < 0) return { ok: false, code: "NOT_FOUND", message: "找不到這筆綁定。", paid_fallback: false };
    const merged = normalizeRecord({ ...all[idx], ...(patch || {}), id }, all[idx]);
    const v = validateRecord(merged);
    if (!v.ok) return { ...v, paid_fallback: false };
    if (all.some((b, i) => i !== idx && b.lineUserId.toLowerCase() === merged.lineUserId.toLowerCase())) {
      return { ok: false, code: "DUPLICATE_LINE_USER_ID", message: "這個 LINE userId 已經綁定過了。", paid_fallback: false };
    }
    all[idx] = merged;
    const saved = writeAll(all);
    return { ok: saved, binding: merged, paid_fallback: false };
  }

  function deleteBinding(id) {
    const all = readAll();
    const next = all.filter((b) => b.id !== id);
    if (next.length === all.length) return { ok: false, code: "NOT_FOUND", paid_fallback: false };
    writeAll(next);
    return { ok: true, paid_fallback: false };
  }

  function exportBindingsJson() {
    return JSON.stringify({
      format: "aivault-mail-shield-line-bindings",
      version: 1,
      officialAccount: LINE_OFFICIAL_ACCOUNT_ID,
      exportedAt: new Date().toISOString(),
      exportedTaipei: formatTaipeiTimestamp(new Date()),
      bindings: readAll(),
    }, null, 2);
  }

  function importBindingsJson(jsonStr, options = {}) {
    const merge = !options || options.merge !== false;
    let parsed;
    try {
      parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
    } catch {
      return { ok: false, code: "INVALID_JSON", message: "檔案不是有效的 JSON。", paid_fallback: false };
    }
    if (containsSecretPattern(typeof jsonStr === "string" ? jsonStr : parsed) || hasSecretKey(parsed)) {
      return { ok: false, code: "SECRET_REJECTED", message: "匯入內容含有疑似密碼或權杖，已拒絕匯入。", paid_fallback: false };
    }
    let arr = null;
    if (Array.isArray(parsed)) arr = parsed;
    else if (parsed && typeof parsed === "object" && Array.isArray(parsed.bindings)) {
      if (parsed.format && parsed.format !== "aivault-mail-shield-line-bindings") {
        return { ok: false, code: "INVALID_FORMAT", message: "不是 LINE 綁定備份格式。", paid_fallback: false };
      }
      arr = parsed.bindings;
    }
    if (!arr) return { ok: false, code: "INVALID_STRUCTURE", message: "備份結構不正確。", paid_fallback: false };
    if (arr.length > MAX_BINDINGS) return { ok: false, code: "TOO_MANY", message: "備份筆數超過上限。", paid_fallback: false };
    const incoming = [];
    for (const item of arr) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, code: "INVALID_RECORD", message: "備份中有格式錯誤的綁定。", paid_fallback: false };
      const rec = normalizeRecord(item);
      const v = validateRecord(rec);
      if (!v.ok) return { ok: false, code: v.code, message: v.message, paid_fallback: false };
      incoming.push(rec);
    }
    const map = new Map();
    if (merge) for (const b of readAll()) map.set(b.lineUserId.toLowerCase(), b);
    for (const b of incoming) map.set(b.lineUserId.toLowerCase(), b);
    const result = Array.from(map.values());
    const saved = writeAll(result);
    return { ok: saved, imported: incoming.length, total: result.length, paid_fallback: false };
  }

  return { storageKey: key, listBindings, getBinding, addBinding, updateBinding, deleteBinding, exportBindingsJson, importBindingsJson };
}

/**
 * 產生寄送前的預覽文字（只預覽，絕不自動寄送）。
 */
export function buildLineSendPreview({ binding, sourceType, emailSummary, customText } = {}) {
  const b = binding && typeof binding === "object" ? binding : null;
  const source = sourceType === "email_summary" ? "email_summary" : "custom";
  let body = "";
  if (source === "email_summary") {
    const s = emailSummary && typeof emailSummary === "object" ? emailSummary : null;
    if (s) {
      const lines = ["【✉️ 信箱衛士信件摘要】"];
      if (s.subject) lines.push("主旨：" + String(s.subject));
      if (s.from) lines.push("寄件者：" + String(s.from));
      if (s.receivedTaipei || s.received_at) lines.push("收件時間：" + (s.receivedTaipei || formatTaipeiTimestamp(s.received_at)));
      if (s.category) lines.push("分類：" + String(s.category));
      if (s.summary || s.body) lines.push("摘要：" + String(s.summary || s.body).slice(0, 600));
      body = lines.join("\n");
    }
  } else {
    body = typeof customText === "string" ? customText : "";
  }
  body = scrubSecrets(body).trim();
  let truncated = false;
  if (body.length > LINE_MESSAGE_MAX_LENGTH) {
    body = body.slice(0, LINE_MESSAGE_MAX_LENGTH - 1) + "…";
    truncated = true;
  }
  const recipientValid = Boolean(b && isValidLineUserId(b.lineUserId));
  return {
    ok: recipientValid && body.length > 0,
    recipientName: b ? scrubSecrets(b.displayName || "") : "",
    recipientLineUserIdMasked: recipientValid ? b.lineUserId.slice(0, 5) + "…" + b.lineUserId.slice(-4) : "",
    recipientValid,
    sourceType: source,
    text: body,
    length: body.length,
    maxLength: LINE_MESSAGE_MAX_LENGTH,
    truncated,
    hasEmailSummary: source !== "email_summary" || Boolean(emailSummary),
    autoSend: false,
    requiresManualConfirmation: true,
    officialAccount: LINE_OFFICIAL_ACCOUNT_ID,
    paid_fallback: false,
  };
}
