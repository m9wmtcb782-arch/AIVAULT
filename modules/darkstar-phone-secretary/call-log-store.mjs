// AIVAULT 電話秘書 — 瀏覽器本地來電留言庫（localStorage，Node 測試時自動改用記憶體）
import { CALL_CATEGORIES, formatTaipeiTimestamp } from "./secretary-core.mjs";

export const STORAGE_KEY = "aivault_phone_secretary_logs_v1";
export const PAID_FALLBACK = false;
export const MAX_CALLS = 500;

// 以片段組合，避免原始碼本身出現完整的密鑰樣式字串
const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}"),
  new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}"),
  new RegExp(["github", "_pat_"].join("") + "[0-9A-Za-z_]{8,}"),
  new RegExp(["xo", "x"].join("") + "[abp]-" + "[0-9A-Za-z-]{8,}"),
  new RegExp(["Bea", "rer"].join("") + "\\s+[0-9A-Za-z._~+/=-]{12,}"),
  new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*PRIVATE KEY"),
  new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z_-]{6,}"),
  new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}"),
];

const SECRET_KEY_NAMES = /(password|passwd|secret|token|api[_-]?key|apikey|private[_-]?key|credential|channel[_-]?secret|access[_-]?token)/i;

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

export function scrubSecrets(value) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  for (const re of SECRET_PATTERNS) s = s.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g"), "[已移除敏感字串]");
  return s;
}

function hasSecretKeyName(obj, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 8) return false;
  if (Array.isArray(obj)) return obj.some((v) => hasSecretKeyName(v, depth + 1));
  for (const [k, v] of Object.entries(obj)) {
    if (SECRET_KEY_NAMES.test(k) && v !== undefined && v !== null && v !== "" && v !== false) return true;
    if (hasSecretKeyName(v, depth + 1)) return true;
  }
  return false;
}

export function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === "function") return storage;
  try {
    const ls = globalThis.localStorage;
    if (ls && typeof ls.getItem === "function") {
      const probe = STORAGE_KEY + "__probe";
      ls.setItem(probe, "1");
      ls.removeItem(probe);
      return ls;
    }
  } catch {
    // Safari 無痕模式等情況改用記憶體
  }
  return createMemoryStorage();
}

function str(v, max = 4000) {
  const s = typeof v === "string" ? v : v == null ? "" : String(v);
  return s.length > max ? s.slice(0, max) : s;
}

function newId() {
  try {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") return "call_" + globalThis.crypto.randomUUID();
  } catch {
    // fallback
  }
  return "call_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10);
}

export function normalizeCallRecord(input = {}) {
  const src = input && typeof input === "object" ? input : {};
  const createdAt = src.createdAt && !Number.isNaN(new Date(src.createdAt).getTime()) ? new Date(src.createdAt).toISOString() : new Date().toISOString();
  const category = CALL_CATEGORIES.includes(src.category) ? src.category : "work";
  const transcript = Array.isArray(src.transcript)
    ? src.transcript.slice(0, 2000).map((t) =>
        typeof t === "string"
          ? { speaker: "caller", text: str(t), taipei: "" }
          : {
              speaker: t && t.speaker === "assistant" ? "assistant" : "caller",
              text: str(t && t.text),
              at: str(t && t.at, 40),
              taipei: str(t && t.taipei, 20) || formatTaipeiTimestamp(t && t.at),
            },
      )
    : [];
  const f = src.fields && typeof src.fields === "object" ? src.fields : {};
  const isDemo = src.isDemo === true;
  return {
    id: str(src.id, 80) || newId(),
    createdAt,
    taipeiTime: formatTaipeiTimestamp(createdAt),
    callerName: str(src.callerName, 120) || "未提供",
    contactInfo: str(src.contactInfo, 200) || "未提供",
    fields: {
      callerName: str(f.callerName ?? src.callerName, 120) || "未提供",
      contactInfo: str(f.contactInfo ?? src.contactInfo, 200) || "未提供",
      purpose: str(f.purpose ?? src.purpose, 1000) || "未提供",
      details: str(f.details ?? src.details, 4000) || "未提供",
      deadline: str(f.deadline ?? src.deadline, 200) || "未提供",
      prepNeeded: str(f.prepNeeded ?? src.prepNeeded, 1000) || "未提供",
    },
    durationSec: Math.max(0, Math.round(Number(src.durationSec) || 0)),
    category,
    categoryLabelZh: str(src.categoryLabelZh, 20),
    urgencyScore: Math.max(0, Math.min(100, Math.round(Number(src.urgencyScore) || 0))),
    needsImmediateCallback: src.needsImmediateCallback === true,
    majorCooperation: src.majorCooperation === true,
    reasons: Array.isArray(src.reasons) ? src.reasons.slice(0, 20).map((r) => str(r, 200)) : [],
    darkstarAssessment: str(src.darkstarAssessment, 2000),
    transcript,
    status: src.status === "handled" ? "handled" : "pending",
    handledAt: src.handledAt ? str(src.handledAt, 40) : null,
    mode: src.mode === "gemini_live" ? "gemini_live" : "text_test",
    recordingStored: false,
    recordingNote: str(src.recordingNote, 300),
    pdpaDisclosed: src.pdpaDisclosed === true,
    isDemo,
    demoLabel: isDemo ? "示範資料" : "",
    no_unauthorized_commitments: true,
    paid_fallback: false,
  };
}

export function createDemoCallRecords(baseTime = new Date("2026-12-26T04:30:00Z")) {
  const base = new Date(baseTime).getTime();
  const mk = (offsetMin, data) =>
    normalizeCallRecord({
      ...data,
      id: "demo_" + data.id,
      createdAt: new Date(base - offsetMin * 60000).toISOString(),
      isDemo: true,
      mode: "text_test",
      pdpaDisclosed: true,
      recordingNote: "示範資料：沒有真實錄音。",
    });
  return [
    mk(0, {
      id: "urgent",
      callerName: "示範來電者 A",
      contactInfo: "0900-000-001（示範）",
      fields: { purpose: "系統異常需要緊急處理", details: "示範：客戶端無法登入，希望儘快回電。", deadline: "今天", prepNeeded: "系統錯誤紀錄" },
      durationSec: 95,
      category: "urgent",
      categoryLabelZh: "緊急",
      urgencyScore: 90,
      needsImmediateCallback: true,
      darkstarAssessment: "暗星判斷：此來電歸類為「緊急」。建議立即通知本人回電。（示範資料）",
      transcript: [
        { speaker: "assistant", text: "（示範）個資法錄音告知…" },
        { speaker: "caller", text: "我是示範來電者 A，系統出事了，請儘快回電。" },
      ],
    }),
    mk(75, {
      id: "coop",
      callerName: "示範來電者 B",
      contactInfo: "demo-b@example.com（示範）",
      fields: { purpose: "洽談重大合作提案", details: "示範：希望討論策略合作與長期專案。", deadline: "下週三", prepNeeded: "公司簡介" },
      durationSec: 180,
      category: "cooperation",
      categoryLabelZh: "合作",
      urgencyScore: 75,
      needsImmediateCallback: true,
      majorCooperation: true,
      darkstarAssessment: "暗星判斷：此來電歸類為「合作」，屬於重大合作。建議立即通知本人回電。（示範資料）",
      transcript: [{ speaker: "caller", text: "（示範）想和您討論重大合作提案。" }],
    }),
    mk(200, {
      id: "spam",
      callerName: "示範來電者 C",
      contactInfo: "未提供",
      fields: { purpose: "推銷貸款優惠方案", details: "示範：推銷內容。", deadline: "無", prepNeeded: "無" },
      durationSec: 40,
      category: "spam_sales",
      categoryLabelZh: "推銷詐騙",
      urgencyScore: 5,
      status: "handled",
      darkstarAssessment: "暗星判斷：此來電歸類為「推銷詐騙」。（示範資料）",
      transcript: [{ speaker: "caller", text: "（示範）我們有貸款優惠方案要介紹。" }],
    }),
  ];
}

export function createCallLogStore(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const storage = resolveStorage(opts.storage);
  const key = typeof opts.storageKey === "string" && opts.storageKey ? opts.storageKey : STORAGE_KEY;

  function readAll() {
    try {
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.calls) ? parsed.calls : [];
      return arr.filter((c) => c && typeof c === "object").map((c) => normalizeCallRecord(c));
    } catch {
      return [];
    }
  }

  function writeAll(calls) {
    const trimmed = calls.slice(0, MAX_CALLS);
    try {
      storage.setItem(key, JSON.stringify({ version: 1, calls: trimmed }));
      return true;
    } catch {
      return false;
    }
  }

  function sortDesc(calls) {
    return calls.slice().sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  function listCalls(filters = {}) {
    const f = filters && typeof filters === "object" ? filters : {};
    let calls = readAll();
    if (f.category && CALL_CATEGORIES.includes(f.category)) calls = calls.filter((c) => c.category === f.category);
    if (f.needsImmediateCallback === true) calls = calls.filter((c) => c.needsImmediateCallback);
    if (f.urgentOrCallback === true) calls = calls.filter((c) => c.needsImmediateCallback || c.category === "urgent");
    if (f.status === "pending" || f.status === "handled") calls = calls.filter((c) => c.status === f.status);
    if (f.isDemo === true || f.isDemo === false) calls = calls.filter((c) => c.isDemo === f.isDemo);
    const q = typeof f.query === "string" ? f.query.trim().toLowerCase() : "";
    if (q) {
      calls = calls.filter((c) =>
        [c.callerName, c.contactInfo, c.fields.purpose, c.fields.details, c.darkstarAssessment, c.categoryLabelZh]
          .join(" ")
          .toLowerCase()
          .includes(q),
      );
    }
    return sortDesc(calls);
  }

  function addCall(record) {
    if (!record || typeof record !== "object") return { ok: false, code: "INVALID_RECORD", paid_fallback: false };
    if (containsSecretPattern(record) || hasSecretKeyName(record)) return { ok: false, code: "SECRET_REJECTED", paid_fallback: false };
    const normalized = normalizeCallRecord(record);
    const calls = readAll().filter((c) => c.id !== normalized.id);
    calls.unshift(normalized);
    const saved = writeAll(sortDesc(calls));
    return { ok: saved, code: saved ? "SAVED" : "STORAGE_WRITE_FAILED", record: normalized, paid_fallback: false };
  }

  function getCall(id) {
    return readAll().find((c) => c.id === id) || null;
  }

  function markHandled(id, handled = true) {
    const calls = readAll();
    const idx = calls.findIndex((c) => c.id === id);
    if (idx < 0) return { ok: false, code: "NOT_FOUND", paid_fallback: false };
    calls[idx] = {
      ...calls[idx],
      status: handled ? "handled" : "pending",
      handledAt: handled ? new Date().toISOString() : null,
    };
    writeAll(calls);
    return { ok: true, record: calls[idx], paid_fallback: false };
  }

  function deleteCall(id) {
    const calls = readAll();
    const next = calls.filter((c) => c.id !== id);
    if (next.length === calls.length) return { ok: false, code: "NOT_FOUND", paid_fallback: false };
    writeAll(next);
    return { ok: true, paid_fallback: false };
  }

  function clearAllCalls() {
    writeAll([]);
    return { ok: true, paid_fallback: false };
  }

  function clearDemoCalls() {
    const calls = readAll();
    const next = calls.filter((c) => !c.isDemo);
    writeAll(next);
    return { ok: true, removed: calls.length - next.length, paid_fallback: false };
  }

  function loadDemoCalls() {
    const calls = readAll().filter((c) => !c.isDemo);
    const demos = createDemoCallRecords();
    writeAll(sortDesc([...demos, ...calls]));
    return { ok: true, added: demos.length, paid_fallback: false };
  }

  function exportCallsJson() {
    return JSON.stringify(
      {
        format: "aivault-phone-secretary-logs",
        version: 1,
        exportedAt: new Date().toISOString(),
        exportedTaipei: formatTaipeiTimestamp(new Date()),
        calls: sortDesc(readAll()),
      },
      null,
      2,
    );
  }

  function importCallsJson(jsonStr, importOptions = {}) {
    const merge = !importOptions || importOptions.merge !== false;
    let parsed;
    try {
      parsed = typeof jsonStr === "string" ? JSON.parse(jsonStr) : jsonStr;
    } catch {
      return { ok: false, code: "INVALID_JSON", message: "檔案不是有效的 JSON。", paid_fallback: false };
    }
    if (containsSecretPattern(typeof jsonStr === "string" ? jsonStr : parsed) || hasSecretKeyName(parsed)) {
      return { ok: false, code: "SECRET_REJECTED", message: "匯入內容含有疑似密碼或權杖欄位，已拒絕匯入。", paid_fallback: false };
    }
    let arr = null;
    if (Array.isArray(parsed)) arr = parsed;
    else if (parsed && typeof parsed === "object" && Array.isArray(parsed.calls)) {
      if (parsed.format && parsed.format !== "aivault-phone-secretary-logs") {
        return { ok: false, code: "INVALID_FORMAT", message: "不是電話秘書留言備份格式。", paid_fallback: false };
      }
      arr = parsed.calls;
    }
    if (!arr) return { ok: false, code: "INVALID_STRUCTURE", message: "備份結構不正確。", paid_fallback: false };
    if (arr.length > MAX_CALLS) return { ok: false, code: "TOO_MANY_RECORDS", message: "備份筆數超過上限。", paid_fallback: false };
    for (const item of arr) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return { ok: false, code: "INVALID_RECORD", message: "備份中有格式錯誤的留言。", paid_fallback: false };
      }
      if (item.category !== undefined && !CALL_CATEGORIES.includes(item.category)) {
        return { ok: false, code: "INVALID_CATEGORY", message: "備份中有未知的來電類別。", paid_fallback: false };
      }
      if (item.createdAt !== undefined && Number.isNaN(new Date(item.createdAt).getTime())) {
        return { ok: false, code: "INVALID_TIME", message: "備份中有無效的時間。", paid_fallback: false };
      }
    }
    const incoming = arr.map((c) => normalizeCallRecord(c));
    let result;
    if (merge) {
      const map = new Map(readAll().map((c) => [c.id, c]));
      for (const c of incoming) map.set(c.id, c);
      result = sortDesc(Array.from(map.values()));
    } else {
      result = sortDesc(incoming);
    }
    const saved = writeAll(result);
    return { ok: saved, code: saved ? "IMPORTED" : "STORAGE_WRITE_FAILED", imported: incoming.length, total: result.length, paid_fallback: false };
  }

  return {
    listCalls,
    addCall,
    getCall,
    markHandled,
    deleteCall,
    clearAllCalls,
    clearDemoCalls,
    loadDemoCalls,
    exportCallsJson,
    importCallsJson,
    storageKey: key,
  };
}
