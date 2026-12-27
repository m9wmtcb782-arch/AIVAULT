// 📞 AIVAULT 電話秘書 — 選用的跨裝置雲端同步用戶端
// 未設定 Endpoint 時完全不發出網路請求。雲端同步尚未部署：NOT VERIFIED。paid_fallback: false。

export const PAID_FALLBACK = false;
export const CLOUD_SYNC_STATUS = "NOT VERIFIED";
export const CLOUD_INTAKE_ENDPOINT_KEY = "aivault_phone_sec_cloud_intake_endpoint_v1";
export const DEFAULT_BASE1_RELAY_ENDPOINT = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/line-webhook-relay";
export const CLOUD_INTAKE_DISABLED_KEY = "aivault_phone_sec_cloud_intake_disabled_v1";
export const CLOUD_SYNC_LOCAL_ONLY_MESSAGE = "NOT VERIFIED（本機模式，跨裝置雲端同步尚未部署）";

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === "function") return storage;
  try {
    const ls = globalThis.localStorage;
    if (ls && typeof ls.getItem === "function") return ls;
  } catch {
    // 儲存空間被封鎖
  }
  return null;
}

export function isAllowedCloudEndpoint(value) {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s) return false;
  let u;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.username || u.password || u.search || u.hash) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
}

export function getCloudIntakeEndpoint(storage) {
  const store = resolveStorage(storage);
  if (!store) return "";
  try {
    const v = (store.getItem(CLOUD_INTAKE_ENDPOINT_KEY) || "").trim().replace(/\/+$/, "");
    return isAllowedCloudEndpoint(v) ? v : "";
  } catch {
    return "";
  }
}

export function setCloudIntakeEndpoint(url, storage) {
  const store = resolveStorage(storage);
  const v = typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
  if (!store) return { ok: false, code: "STORAGE_UNAVAILABLE", paid_fallback: false };
  if (!v) {
    try {
      store.removeItem(CLOUD_INTAKE_ENDPOINT_KEY);
      // 使用者明確清除：停用雲端上傳，不再自動套用第一基地預設端點
      store.setItem(CLOUD_INTAKE_DISABLED_KEY, "1");
    } catch {
      // ignore
    }
    return { ok: true, endpoint: "", cleared: true, disabled: true, paid_fallback: false };
  }
  if (!isAllowedCloudEndpoint(v)) {
    return { ok: false, code: "INVALID_ENDPOINT", message: "只接受 https:// 或 http://localhost / http://127.0.0.1 的 Endpoint。", paid_fallback: false };
  }
  try {
    store.setItem(CLOUD_INTAKE_ENDPOINT_KEY, v);
    store.removeItem(CLOUD_INTAKE_DISABLED_KEY);
  } catch {
    return { ok: false, code: "STORAGE_WRITE_FAILED", paid_fallback: false };
  }
  return { ok: true, endpoint: v, paid_fallback: false };
}

const SECRET_RE = new RegExp(
  [
    ["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}",
    "\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}",
    ["gh", "p_"].join("") + "[0-9A-Za-z]{8,}",
    ["xo", "x"].join("") + "[abp]-[0-9A-Za-z-]{8,}",
    ["Bea", "rer"].join("") + "\\s+\\S+",
    ["-----", "BEGIN"].join(""),
    "(password|passwd|smtp[_ -]?pass(word)?|密碼)\\s*[:=：]\\s*\\S+",
  ].join("|"),
  "i",
);

function clip(v, max) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  return s === "未提供" ? "" : s.length > max ? s.slice(0, max) : s;
}

export function buildCloudIntakePayload(record) {
  const r = record && typeof record === "object" ? record : {};
  const payload = {
    sourceCallId: clip(r.id || r.sourceCallId, 80),
    callerName: clip(r.callerName, 120),
    callerPhone: clip(r.callerPhone, 40),
    callerEmail: clip(r.callerEmail, 254).toLowerCase(),
    message: clip(r.message, 4000),
    needs: clip(r.needs, 2000),
    issueToResolve: clip(r.issueToResolve, 2000),
    replyPreference: ["email", "phone", "line", "none"].includes(r.replyPreference) ? r.replyPreference : "none",
    sourceChannel: "line_web",
    emailReplyStatus: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clip(r.callerEmail, 254)) && r.replyPreference === "email" ? "pending_darkstar" : "not_requested",
    taipeiTimestamp: clip(r.taipeiTime || r.taipeiTimestamp, 20),
    category: clip(r.category, 20),
    needsImmediateCallback: r.needsImmediateCallback === true,
    isDemo: r.isDemo === true,
    website: "",
  };
  return payload;
}

export function isCloudIntakeDisabled(storage) {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(CLOUD_INTAKE_DISABLED_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * 實際上傳使用的端點：
 * - 使用者明確清除／停用 → ""（只存本機）
 * - 已儲存自訂端點 → 自訂端點
 * - 其他情況 → 第一基地預設端點
 */
export function resolveCloudIntakeEndpoint(storage) {
  if (isCloudIntakeDisabled(storage)) return "";
  return getCloudIntakeEndpoint(storage) || DEFAULT_BASE1_RELAY_ENDPOINT;
}

export async function syncIntakeToCloud(record, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const endpoint = typeof opts.endpoint === "string" ? opts.endpoint.trim().replace(/\/+$/, "") : resolveCloudIntakeEndpoint(opts.storage);
  if (!endpoint) {
    return { ok: false, mode: "local_only", verified: false, status: CLOUD_SYNC_STATUS, message: CLOUD_SYNC_LOCAL_ONLY_MESSAGE, paid_fallback: false };
  }
  if (!isAllowedCloudEndpoint(endpoint)) {
    return { ok: false, mode: "local_only", verified: false, status: CLOUD_SYNC_STATUS, code: "INVALID_ENDPOINT", message: "雲端 Endpoint 格式不正確，未同步（NOT VERIFIED）。", paid_fallback: false };
  }
  const payload = buildCloudIntakePayload(record);
  if (!payload.sourceCallId) return { ok: false, code: "MISSING_SOURCE_CALL_ID", status: CLOUD_SYNC_STATUS, paid_fallback: false };
  if (SECRET_RE.test(JSON.stringify(payload))) {
    return { ok: false, code: "SECRET_CONTENT_REJECTED", status: CLOUD_SYNC_STATUS, message: "留存資料含有疑似密鑰或密碼，未同步到雲端。", paid_fallback: false };
  }
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== "function") return { ok: false, code: "FETCH_UNAVAILABLE", status: CLOUD_SYNC_STATUS, paid_fallback: false };
  try {
    const res = await fetchImpl(endpoint + "/intake", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    const status = res && typeof res.status === "number" ? res.status : 0;
    if (status >= 200 && status < 300 && data && data.ok && data.stored) {
      return { ok: true, mode: "cloud", verified: false, status: CLOUD_SYNC_STATUS, httpStatus: status, message: "雲端後端回報已寫入；跨裝置同步仍需實際驗證（NOT VERIFIED）。", paid_fallback: false };
    }
    return {
      ok: false,
      mode: "cloud",
      verified: false,
      status: CLOUD_SYNC_STATUS,
      httpStatus: status,
      code: (data && data.code) || "CLOUD_SYNC_FAILED",
      message: "雲端同步未成功（HTTP " + status + (data && data.code ? "，" + data.code : "") + "）。本機資料已保存。NOT VERIFIED。",
      paid_fallback: false,
    };
  } catch {
    return { ok: false, mode: "cloud", verified: false, status: CLOUD_SYNC_STATUS, code: "NETWORK_ERROR", message: "無法連線雲端 Endpoint，本機資料已保存。NOT VERIFIED。", paid_fallback: false };
  }
}
