// Per-user local history of composed drafts. Attachment contents are never stored.
import { formatTaipeiDateTime } from "./weekly-digest.mjs";

export const MAX_DRAFT_HISTORY_ITEMS = 50;
export const DRAFT_HISTORY_PREFIX = "darkstar_mail_shield_draft_history_v1:";
export const paid_fallback = false;

const SECRET_KEY = /password|passwd|pwd|token|api[_-]?key|secret|credential|authorization|private[_-]?key|密碼|權杖/i;
const SECRET_VALUE = /(?:gsk_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]+|\bBearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}
function resultError(error) {
  return {
    ok: false,
    code: error?.code || (error?.name === "QuotaExceededError" ? "STORAGE_FULL" : "STORAGE_ERROR"),
    error: error?.name === "QuotaExceededError" ? "瀏覽器儲存空間不足，無法儲存草稿紀錄。" : (error?.message || "無法使用草稿紀錄。"),
  };
}
function normalizeUser(userId) {
  if (typeof userId !== "string" || !userId.trim()) fail("INVALID_USER", "缺少使用者識別資料。");
  return userId.trim().toLowerCase();
}
export function draftHistoryStorageKey(userId) {
  return DRAFT_HISTORY_PREFIX + normalizeUser(userId);
}
function resolveStorage(storage) {
  if (storage != null) {
    if (typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      fail("STORAGE_UNAVAILABLE", "無法使用草稿紀錄儲存空間。");
    }
    return storage;
  }
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch { /* Storage may be blocked. */ }
  return fail("STORAGE_UNAVAILABLE", "無法使用草稿紀錄儲存空間。");
}

function containsSecret(value, seen = new Set()) {
  if (typeof value === "string") return SECRET_VALUE.test(value);
  if (!value || typeof value !== "object") return false;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
  if (typeof Blob !== "undefined" && value instanceof Blob) {
    return typeof value.name === "string" && SECRET_VALUE.test(value.name);
  }
  if (seen.has(value)) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    // Finalized sessions carry a local confirmation token; strip it without rejecting the draft.
    if (key === "confirmation_token") continue;
    if (SECRET_KEY.test(key) || containsSecret(value[key], seen)) return true;
  }
  return false;
}

function text(value, label, required = false) {
  if (value == null && !required) return "";
  if (typeof value !== "string" || (required && !value.trim())) {
    fail("INVALID_DRAFT", label + "格式無效。");
  }
  return value;
}

function iso(value, fallback) {
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  return fallback;
}

function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return "draft_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function sanitize(input, existing = null, stored = false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("INVALID_DRAFT", "草稿紀錄格式無效。");
  if (containsSecret(input)) fail("SECRET_DETECTED", "草稿含有疑似密碼、權杖或 API 金鑰，未儲存此紀錄。");
  if (input.paid_fallback === true) fail("INVALID_DRAFT", "草稿紀錄不允許使用付費備援。");

  const nested = input.draft && typeof input.draft === "object" ? input.draft : null;
  const d = nested || input;
  const recipient = d.recipient;
  if (!recipient || typeof recipient !== "object" || Array.isArray(recipient)) {
    fail("INVALID_DRAFT", "草稿缺少收件者。");
  }
  const email = text(recipient.email, "收件者 Email", true).trim();
  if (!/^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\].]+(?:\.[^\s@<>(),;:"\[\].]+)+$/.test(email)) {
    fail("INVALID_DRAFT", "收件者 Email 格式無效。");
  }

  let status = input.status ?? (input.state === "confirmed_ready_to_send" ? "confirmed_ready_to_send" : "draft");
  if (status !== "draft" && status !== "confirmed_ready_to_send") fail("INVALID_DRAFT", "草稿狀態無效。");

  const sourceAttachments = nested ? (input.attachments ?? d.attachments ?? []) : (d.attachments ?? []);
  if (!Array.isArray(sourceAttachments)) fail("INVALID_DRAFT", "附件格式無效。");
  const attachments = sourceAttachments.map((a) => {
    if (!a || typeof a !== "object") fail("INVALID_DRAFT", "附件格式無效。");
    const size = a.size ?? 0;
    if (typeof size !== "number" || !Number.isFinite(size) || size < 0) fail("INVALID_DRAFT", "附件大小無效。");
    return {
      name: text(a.name ?? a.filename, "附件檔名", true),
      size,
      mime: text(a.mime ?? a.type ?? "", "附件類型"),
      category: text(a.category ?? "", "附件分類"),
    };
  });

  const now = new Date().toISOString();
  const created_at = existing ? existing.created_at : iso(input.created_at, now);
  const updated_at = stored ? iso(input.updated_at, created_at) : now;
  const id = input.id == null || input.id === "" ? newId() : text(input.id, "草稿識別碼", true);
  const record = {
    id,
    created_at,
    updated_at,
    timestamp_display: formatTaipeiDateTime(updated_at),
    recipient: {
      name: text(recipient.name ?? "", "收件者姓名"),
      role_company: text(recipient.role_company ?? "", "職業／公司"),
      email,
    },
    subject: text(d.subject ?? "", "主旨"),
    body: text(d.body ?? "", "內文"),
    attachments,
    status,
    paid_fallback: false,
  };
  // Preserve composition details so continued editing keeps the original text.
  if (Array.isArray(d.points)) record.points = d.points.map((p) => text(p, "內文重點"));
  if (["neutral", "formal", "concise", "casual"].includes(d.tone)) record.tone = d.tone;
  return record;
}

function readAll(userId, store) {
  const raw = store.getItem(draftHistoryStorageKey(userId));
  if (raw == null || raw === "") return [];
  let data;
  try { data = JSON.parse(raw); }
  catch { return fail("CORRUPTED_HISTORY", "草稿紀錄資料損毀，未覆寫現有資料。"); }
  if (!Array.isArray(data)) fail("CORRUPTED_HISTORY", "草稿紀錄資料損毀，未覆寫現有資料。");
  try {
    return data.map((item) => sanitize(item, null, true));
  } catch {
    return fail("CORRUPTED_HISTORY", "草稿紀錄資料無效，未覆寫現有資料。");
  }
}

function writeAll(userId, store, records) {
  store.setItem(draftHistoryStorageKey(userId), JSON.stringify(records));
}

export function listDraftHistory(userId, storage) {
  const store = resolveStorage(storage);
  return readAll(userId, store)
    .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
    .slice(0, MAX_DRAFT_HISTORY_ITEMS);
}

export function saveDraftHistoryRecord(userId, record, storage) {
  try {
    const store = resolveStorage(storage);
    draftHistoryStorageKey(userId);
    if (!record || typeof record !== "object" || Array.isArray(record)) fail("INVALID_DRAFT", "草稿紀錄格式無效。");
    if (containsSecret(record)) fail("SECRET_DETECTED", "草稿含有疑似密碼、權杖或 API 金鑰，未儲存此紀錄。");
    const current = readAll(userId, store);
    const existing = record.id ? current.find((item) => item.id === record.id) || null : null;
    const saved = sanitize(record, existing);
    const next = [saved, ...current.filter((item) => item.id !== saved.id)]
      .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))
      .slice(0, MAX_DRAFT_HISTORY_ITEMS);
    writeAll(userId, store, next);
    return { ok: true, record: saved, total: next.length };
  } catch (error) {
    return resultError(error);
  }
}

export function deleteDraftHistoryRecord(userId, recordId, storage) {
  try {
    const store = resolveStorage(storage);
    const current = readAll(userId, store);
    const next = current.filter((item) => item.id !== recordId);
    if (next.length !== current.length) writeAll(userId, store, next);
    return { ok: true, deleted: next.length !== current.length, total: next.length };
  } catch (error) {
    return resultError(error);
  }
}

export function clearDraftHistory(userId, storage) {
  try {
    const store = resolveStorage(storage);
    const key = draftHistoryStorageKey(userId);
    if (typeof store.removeItem === "function") store.removeItem(key);
    else store.setItem(key, "[]");
    return { ok: true, total: 0 };
  } catch (error) {
    return resultError(error);
  }
}
