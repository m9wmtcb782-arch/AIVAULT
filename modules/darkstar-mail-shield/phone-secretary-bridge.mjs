// ✉️ 信箱衛士 ← 📞 AIVAULT 電話秘書 橋接：讀取待回信來電並產生暗星回信草稿
// 只產生本機草稿，絕不自動寄送；真實 SMTP 寄送：NOT VERIFIED。$0、paid_fallback: false。
import {
  deriveStructuredIntake,
  isValidEmail,
  formatTaipeiTimestamp,
  checkCommitmentGuardrail,
  EMAIL_REPLY_STATUSES,
} from "../darkstar-phone-secretary/secretary-core.mjs";

export const PAID_FALLBACK = false;
export const LIVE_SMTP_STATUS = "NOT VERIFIED";
export const PHONE_SECRETARY_STORAGE_KEY = "aivault_phone_secretary_logs_v1";
export const DRAFT_STATUS_LABEL = "NOT VERIFIED（本機草稿模式，尚未自動寄出）";

const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}", "g"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}", "g"),
  new RegExp(["gs", "k_"].join("") + "[0-9A-Za-z]{8,}", "g"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}", "g"),
  new RegExp(["github", "_pat_"].join("") + "[0-9A-Za-z_]{8,}", "g"),
  new RegExp(["xo", "x"].join("") + "[abp]-" + "[0-9A-Za-z-]{8,}", "g"),
  new RegExp(["Bea", "rer"].join("") + "\\s+\\S+", "g"),
  new RegExp(["-----", "BEGIN"].join("") + "[\\s\\S]*?" + ["-----", "END"].join("") + "[A-Z ]*-----", "g"),
  new RegExp(["-----", "BEGIN"].join("") + "[A-Z ]*-----", "g"),
  new RegExp(["sb", "_secret_"].join("") + "[0-9A-Za-z_-]{6,}", "g"),
  new RegExp("\\b" + ["ey", "J"].join("") + "[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}(?:\\.[A-Za-z0-9_-]+)?", "g"),
  /(smtp[_ -]?(?:pass(?:word)?|pwd)|password|passwd|密碼|應用程式密碼)\s*[:=：]\s*\S+/gi,
];

export function scrubSecrets(value) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  for (const re of SECRET_PATTERNS) s = s.replace(re, "[已移除敏感字串]");
  return s;
}

function resolveStorage(storage) {
  if (storage && typeof storage.getItem === "function" && typeof storage.setItem === "function") return storage;
  try {
    const ls = globalThis.localStorage;
    if (ls && typeof ls.getItem === "function") return ls;
  } catch {
    // 儲存空間被封鎖
  }
  return null;
}

function readCalls(storage) {
  const store = resolveStorage(storage);
  if (!store) return { store: null, calls: [], wrapper: null };
  try {
    const raw = store.getItem(PHONE_SECRETARY_STORAGE_KEY);
    if (!raw) return { store, calls: [], wrapper: null };
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return { store, calls: parsed, wrapper: null };
    if (parsed && typeof parsed === "object" && Array.isArray(parsed.calls)) return { store, calls: parsed.calls, wrapper: parsed };
    return { store, calls: [], wrapper: null };
  } catch {
    return { store, calls: [], wrapper: null };
  }
}

function str(v, max = 4000) {
  const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v).trim();
  const t = s === "未提供" ? "" : s;
  return t.length > max ? t.slice(0, max) : t;
}

export function normalizePhoneCallForBridge(input) {
  const src = input && typeof input === "object" ? input : {};
  const d = deriveStructuredIntake(src);
  const createdAt = src.createdAt && !Number.isNaN(new Date(src.createdAt).getTime()) ? new Date(src.createdAt).toISOString() : "";
  const email = typeof src.callerEmail === "string" && !src.callerEmail.trim() ? "" : d.callerEmail;
  return {
    id: str(src.id, 80),
    createdAt,
    taipeiTime: str(src.taipeiTime, 20) || (createdAt ? formatTaipeiTimestamp(createdAt) : "時間未提供"),
    callerName: str(src.callerName, 120) || str(d.callerName, 120),
    callerPhone: typeof src.callerPhone === "string" ? str(src.callerPhone, 40) : str(d.callerPhone, 40),
    callerEmail: isValidEmail(email) ? email.toLowerCase() : "",
    message: str(src.message) || str(d.message),
    needs: str(src.needs, 2000) || str(d.needs, 2000),
    issueToResolve: str(src.issueToResolve, 2000) || str(d.issueToResolve, 2000),
    replyPreference: d.replyPreference,
    emailReplyStatus: d.emailReplyStatus,
    category: str(src.category, 20),
    isDemo: src.isDemo === true,
    demoLabel: src.isDemo === true ? "示範資料" : "",
    paid_fallback: false,
  };
}

/**
 * 讀取電話秘書待回信清單。預設包含 pending_darkstar 與 draft_ready；
 * options.includeSent = true 時也包含 sent_confirmed。
 */
export function loadPhoneSecretaryEmailQueue(storage, options = {}) {
  const { calls } = readCalls(storage);
  const includeSent = Boolean(options && options.includeSent);
  const allowed = includeSent ? ["pending_darkstar", "draft_ready", "sent_confirmed"] : ["pending_darkstar", "draft_ready"];
  const items = calls
    .filter((c) => c && typeof c === "object" && c.id)
    .map((c) => normalizePhoneCallForBridge(c))
    .filter((c) => c.callerEmail && (c.replyPreference === "email" || c.emailReplyStatus !== "not_requested") && allowed.includes(c.emailReplyStatus));
  items.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
  return { ok: true, items, count: items.length, liveSmtpStatus: LIVE_SMTP_STATUS, paid_fallback: false };
}

export function getPhoneSecretaryCall(id, storage) {
  const { calls } = readCalls(storage);
  const found = calls.find((c) => c && typeof c === "object" && c.id === id);
  return found ? normalizePhoneCallForBridge(found) : null;
}

export function updatePhoneCallReplyStatus(id, status, storage) {
  if (!["pending_darkstar", "draft_ready", "sent_confirmed"].includes(status) || !EMAIL_REPLY_STATUSES.includes(status)) {
    return { ok: false, code: "INVALID_EMAIL_REPLY_STATUS", paid_fallback: false };
  }
  const { store, calls, wrapper } = readCalls(storage);
  if (!store) return { ok: false, code: "STORAGE_UNAVAILABLE", paid_fallback: false };
  const idx = calls.findIndex((c) => c && typeof c === "object" && c.id === id);
  if (idx < 0) return { ok: false, code: "NOT_FOUND", paid_fallback: false };
  const updated = { ...calls[idx], emailReplyStatus: status };
  if (status === "sent_confirmed") updated.emailReplyUpdatedAt = new Date().toISOString();
  const next = calls.slice();
  next[idx] = updated;
  try {
    store.setItem(PHONE_SECRETARY_STORAGE_KEY, JSON.stringify(wrapper ? { ...wrapper, calls: next } : { version: 1, calls: next }));
  } catch {
    return { ok: false, code: "STORAGE_WRITE_FAILED", paid_fallback: false };
  }
  return { ok: true, record: normalizePhoneCallForBridge(updated), paid_fallback: false };
}

function clip(s, max) {
  const t = String(s || "").replace(/[\r\n]+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function sanitizeHeader(s) {
  return String(s || "").replace(/[\r\n]+/g, " ").trim();
}

const GUARDRAIL_NOTE =
  "本信件由 AIVAULT 暗星秘書協助初步回覆與資料整理，不代表開創者簽署合約、承諾金額或任何法律義務；正式合作與報價將由開創者親自確認。";

export function buildDarkstarEmailReplyDraft(callRecord) {
  const rec = normalizePhoneCallForBridge(callRecord);
  if (!rec.callerEmail) {
    return { ok: false, code: "INVALID_CALLER_EMAIL", message: "此來電沒有有效的聯絡信箱。", no_unauthorized_commitments: true, paid_fallback: false, liveSmtpStatus: LIVE_SMTP_STATUS };
  }
  const clean = (v) => scrubSecrets(v).trim();
  const name = clean(rec.callerName);
  const message = clean(rec.message);
  const needs = clean(rec.needs);
  const issue = clean(rec.issueToResolve);
  const topic = clip(needs || issue || message || "來電留言", 30);
  const subject = sanitizeHeader("【AIVAULT 暗星秘書回覆】關於您的來電留言：" + topic);
  const lines = [
    (name ? name : "您好") + (name ? " 您好：" : "："),
    "",
    "感謝您來電 AIVAULT 電話秘書。暗星已完整記錄您的來電留言，並已轉呈 AIVAULT 開創者。",
    "",
    "【您的來電資料整理】",
    "來電時間：" + rec.taipeiTime + "（台北時間）",
    "留言內容：" + (message || "（未提供）"),
    "需求：" + (needs || "（未提供）"),
    "需要解決的事情：" + (issue || "（未提供）"),
    "",
    "開創者會在確認內容後，視需要親自與您聯繫。若以上整理有需要補充或更正之處，歡迎直接回覆本信告知。",
    "",
    GUARDRAIL_NOTE,
    "",
    "AIVAULT 暗星秘書",
  ];
  let body = scrubSecrets(lines.join("\n"));
  const guard = checkCommitmentGuardrail(body.replace(GUARDRAIL_NOTE, ""));
  let guardrailApplied = false;
  if (!guard.safe) {
    // 來電內容若含疑似承諾語句，改以中性摘要呈現，避免草稿被解讀為代為承諾
    guardrailApplied = true;
    body = scrubSecrets(
      [
        (name ? name + " 您好：" : "您好："),
        "",
        "感謝您來電 AIVAULT 電話秘書。暗星已完整記錄您的來電留言，並已轉呈 AIVAULT 開創者。",
        "",
        "【您的來電資料整理】",
        "來電時間：" + rec.taipeiTime + "（台北時間）",
        "留言內容：（來電內容已記錄，將由開創者親自確認後回覆）",
        "",
        GUARDRAIL_NOTE,
        "",
        "AIVAULT 暗星秘書",
      ].join("\n"),
    );
  }
  const mailtoUrl =
    "mailto:" + encodeURIComponent(rec.callerEmail).replace(/%40/g, "@") +
    "?subject=" + encodeURIComponent(subject) +
    "&body=" + encodeURIComponent(body.replace(/\r?\n/g, "\r\n"));
  return {
    ok: true,
    callId: rec.id,
    to: rec.callerEmail,
    subject,
    body,
    mailtoUrl,
    guardrailApplied,
    no_unauthorized_commitments: true,
    paid_fallback: false,
    liveSmtpStatus: LIVE_SMTP_STATUS,
    statusLabel: DRAFT_STATUS_LABEL,
    autoSend: false,
    isDemo: rec.isDemo,
  };
}
