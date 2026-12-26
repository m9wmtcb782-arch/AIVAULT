// Validates and stores sanitized Dark Star scan reports. Browser and Node compatible.

export const MAX_REPORT_BYTES = 5 * 1024 * 1024;
const MAX_ITEMS = 5000;
const CATEGORIES = {
  scam: "疑似詐騙／釣魚",
  bank: "銀行通知",
  school: "學校通知",
  ads: "廣告／垃圾郵件",
  general: "一般重要信件",
};
const THREATS = {
  virus: "☣️ 病毒／惡意附件郵件",
  phishing: "🎣 釣魚郵件",
  scam: "🚨 詐騙郵件",
  none: "未攔截",
};
const FORBIDDEN_KEYS = [
  "password", "app_password", "apppassword", "darkstar_mail_pass", "api_key", "apikey",
  "token", "access_token", "refresh_token", "secret", "authorization", "service_role", "private_key",
].map((key) => key.replace(/[^a-z0-9]/g, ""));
const SECRET_PATTERNS = [
  /gsk_[A-Za-z0-9_-]{8,}/,
  /AIza[A-Za-z0-9_-]{12,}/,
  /ghp_[A-Za-z0-9]{12,}/,
  /sk-[A-Za-z0-9_-]{12,}/,
  /Bearer\s+[A-Za-z0-9._-]{12,}/,
  /eyJ[A-Za-z0-9_-]{15,}\.eyJ/,
];

class ReportError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function reject(code, message) {
  throw new ReportError(code, message);
}

function isObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasSecret(text) {
  return SECRET_PATTERNS.some((pattern) => pattern.test(text));
}

function inspect(root) {
  const stack = [{ value: root, depth: 0 }];
  const seen = new Set();
  let visited = 0;
  let paid = false;
  while (stack.length) {
    const { value, depth } = stack.pop();
    visited += 1;
    if (depth > 40 || visited > 200000) reject("INVALID_SCHEMA", "掃描回報結構過於複雜或包含循環參照。");
    if (typeof value === "string") {
      if (hasSecret(value)) reject("SECRET_DETECTED", "掃描回報含有疑似密碼、API 金鑰或權杖，已拒絕匯入。");
      continue;
    }
    if (!value || typeof value !== "object") continue;
    if (seen.has(value)) {
      // Shared references are allowed only if the serialized form is bounded; reject cycles below.
    }
    seen.add(value);
    if (!Array.isArray(value) && !isObject(value)) reject("INVALID_SCHEMA", "掃描回報包含無效的資料格式。");
    for (const [key, child] of Object.entries(value)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (FORBIDDEN_KEYS.some((forbidden) => normalized.includes(forbidden)) || hasSecret(key)) {
        reject("SECRET_DETECTED", "掃描回報含有禁止的機密欄位，已拒絕匯入。");
      }
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        reject("INVALID_SCHEMA", "掃描回報包含不允許的欄位。");
      }
      if (key === "paid_fallback" && child !== false) paid = true;
      stack.push({ value: child, depth: depth + 1 });
    }
  }
  return paid;
}

function clean(value, limit = 500) {
  if (value == null) return "";
  return String(value)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, limit);
}

function optionalText(value, field, limit = 500) {
  if (value == null) return null;
  if (typeof value !== "string") reject("INVALID_SCHEMA", "掃描回報欄位格式錯誤：" + field + "。");
  return clean(value, limit);
}

function optionalBool(value, field, fallback = false) {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") reject("INVALID_SCHEMA", "掃描回報欄位格式錯誤：" + field + "。");
  return value;
}

function stringList(value, field) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    reject("INVALID_SCHEMA", "掃描回報欄位格式錯誤：" + field + "。");
  }
  return value.slice(0, 100).map((item) => clean(item, 1000));
}

function makeDarkstar(c, original = null) {
  const q = original && isObject(original.quarantine_status) ? original.quarantine_status : {};
  return {
    threat_type: c.threat_type,
    threat_label: original && typeof original.threat_label === "string" ? clean(original.threat_label, 200) : THREATS[c.threat_type],
    risk_score: c.risk_score,
    summary: original && typeof original.summary === "string"
      ? clean(original.summary, 1500)
      : (c.intercepted ? THREATS[c.threat_type] + "，風險分 " + c.risk_score + "/100" : "未攔截"),
    reasons: original && original.reasons !== undefined ? stringList(original.reasons, "darkstar_report.reasons") : c.reasons.slice(),
    quarantine_status: {
      attachments_blocked: q.attachments_blocked === true || c.threat_type === "virus",
      links_disabled: typeof q.links_disabled === "boolean" ? q.links_disabled : c.intercepted,
      label: typeof q.label === "string" ? clean(q.label, 300) : (c.intercepted ? "已隔離：未下載附件／未點擊連結" : "未隔離"),
    },
    paid_fallback: false,
  };
}

function formatTime(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return clean(value, 80);
  return new Intl.DateTimeFormat("zh-TW", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date) + "（台北時間）";
}

export function formatShieldReportTime(value) {
  return formatTime(value) || "未提供";
}

function normalizeItem(item, index) {
  const prefix = "第 " + (index + 1) + " 封郵件";
  if (!isObject(item)) reject("INVALID_SCHEMA", prefix + "的格式無效。");
  if (typeof item.category !== "string" || !Object.prototype.hasOwnProperty.call(CATEGORIES, item.category)) {
    reject("INVALID_SCHEMA", prefix + "的分類無效。");
  }
  if (typeof item.threat_type !== "string" || !Object.prototype.hasOwnProperty.call(THREATS, item.threat_type)) {
    reject("INVALID_SCHEMA", prefix + "的威脅類型無效。");
  }
  if (typeof item.risk_score !== "number" || !Number.isFinite(item.risk_score) || item.risk_score < 0 || item.risk_score > 100) {
    reject("INVALID_SCHEMA", prefix + "的風險分數必須介於 0 到 100。");
  }
  if (typeof item.intercepted !== "boolean") reject("INVALID_SCHEMA", prefix + "缺少有效的攔截狀態。");

  let uid = null;
  if (item.uid != null) {
    if (typeof item.uid === "number" && Number.isFinite(item.uid)) uid = item.uid;
    else if (typeof item.uid === "string") uid = clean(item.uid, 200);
    else reject("INVALID_SCHEMA", prefix + "的 UID 無效。");
  }

  const domain = (optionalText(item.from_domain, "from_domain", 253) || "").toLowerCase();
  if (domain && !/^[a-z0-9\u0080-\uffff._-]+$/i.test(domain)) {
    reject("INVALID_SCHEMA", prefix + "的寄件網域無效。");
  }
  let from = domain ? "sender@" + domain : "unknown@unknown.invalid";
  const candidate = item.from_email ?? item.from;
  if (candidate != null) {
    if (typeof candidate !== "string") reject("INVALID_SCHEMA", prefix + "的寄件者格式無效。");
    const match = candidate.trim().match(/^(?:[^<>]*<([^<>]+)>|([^<>\s]+))$/);
    const address = match ? (match[1] || match[2] || "").trim().toLowerCase() : "";
    if (/^[^\s@<>"',;]+@[^\s@<>"',;]+$/.test(address)) {
      const addressDomain = address.slice(address.lastIndexOf("@") + 1);
      if (domain && addressDomain !== domain) reject("INVALID_SCHEMA", prefix + "的寄件者與寄件網域不一致。");
      from = address;
    }
  }

  let senderIdentity = null;
  const identityFields = [item.sender_key, item.sender_masked, item.sender_hash];
  if (identityFields.some((value) => value != null)) {
    const [key, masked, hash] = identityFields;
    if (typeof key !== "string" || typeof masked !== "string" || typeof hash !== "string" ||
        key.length > 320 || masked.length > 320 || !/^[0-9a-f]{12}$/.test(hash)) {
      reject("INVALID_SCHEMA", prefix + "的寄件者識別資料無效。");
    }
    const normalizedKey = key.toLowerCase();
    const normalizedMasked = masked.toLowerCase();
    const keyAt = normalizedKey.lastIndexOf("@");
    const maskAt = normalizedMasked.lastIndexOf("@");
    const keyDomain = keyAt > 0 ? normalizedKey.slice(keyAt + 1) : "";
    const maskDomain = maskAt > 0 ? normalizedMasked.slice(maskAt + 1) : "";
    if (!keyDomain || keyDomain !== maskDomain || (domain && keyDomain !== domain) ||
        !/^[a-z0-9\u0080-\uffff._-]+$/i.test(keyDomain)) {
      reject("INVALID_SCHEMA", prefix + "的寄件者識別資料與網域不一致。");
    }
    if (normalizedKey.startsWith("hash:")) {
      const localMask = Array.from(normalizedMasked.slice(0, maskAt));
      if (normalizedKey !== "hash:" + hash + "@" + keyDomain ||
          localMask.length !== 4 || localMask.slice(1).join("") !== "***" ||
          /[\s<>@*]/.test(localMask[0])) {
        reject("INVALID_SCHEMA", prefix + "的遮蔽寄件者資料無效。");
      }
    } else if (normalizedKey !== normalizedMasked || !/^[^\s@<>"'*,;]+@[^\s@<>"'*,;]+$/.test(normalizedKey)) {
      reject("INVALID_SCHEMA", prefix + "的寄件者識別資料無效。");
    }
    senderIdentity = { sender_key: normalizedKey, sender_masked: normalizedMasked, sender_hash: hash };
    from = normalizedMasked;
  }

  const subject = optionalText(item.subject_preview ?? item.subject, "subject_preview", 300) || "";
  const date = optionalText(item.date ?? item.received_at, "date", 120);
  const rawMessageId = item.message_id ?? item.messageId;
  if (rawMessageId != null && typeof rawMessageId !== "string") reject("INVALID_SCHEMA", prefix + "的郵件識別碼無效。");
  const messageId = rawMessageId ? rawMessageId.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 998) : "";
  const classification = {
    category: item.category,
    category_label: CATEGORIES[item.category],
    threat_type: item.threat_type,
    risk_score: item.risk_score,
    intercepted: item.intercepted,
    official_verified: optionalBool(item.official_verified, "official_verified"),
    official_label: optionalText(item.official_label, "official_label", 300),
    user_trusted: optionalBool(item.user_trusted, "user_trusted"),
    reasons: stringList(item.reasons, "reasons"),
    recommended_action: optionalText(item.recommended_action, "recommended_action", 100) || (item.intercepted ? "quarantine" : "keep"),
    semantic_mode: optionalText(item.semantic_mode, "semantic_mode", 100) || "rule_only_fallback",
    semantic_reason: optionalText(item.semantic_reason, "semantic_reason", 300),
    darkstar_report: null,
    paid_fallback: false,
  };
  if (item.darkstar_report != null && !isObject(item.darkstar_report)) {
    reject("INVALID_SCHEMA", prefix + "的暗星分析報告格式無效。");
  }
  classification.darkstar_report = makeDarkstar(classification, item.darkstar_report || null);

  // Retain only explicit authentication indicators, never arbitrary imported content.
  const auth = {};
  for (const key of ["spf", "dkim", "dmarc"]) {
    if (typeof item[key] === "string") auth[key] = clean(item[key], 30).toLowerCase();
  }
  const hard = hardIndicators(classification, item);
  classification.hard_intercepted = hard;
  if (hard) {
    classification.intercepted = true;
    classification.official_verified = false;
    classification.official_label = null;
    classification.user_trusted = false;
    classification.category = "scam";
    classification.category_label = CATEGORIES.scam;
    classification.recommended_action = "quarantine";
    if (classification.threat_type === "none") classification.threat_type = "phishing";
  }

  const summary = optionalText(item.semantic_summary, "semantic_summary", 500);
  const bodyParts = ["此郵件來自匯入的暗星掃描回報，回報不包含原始郵件內文。"];
  if (summary) bodyParts.push("語意摘要：" + summary);
  else if (classification.darkstar_report.summary) bodyParts.push("檢測摘要：" + classification.darkstar_report.summary);

  return {
    id: "imported-" + (index + 1) + "-" + (uid == null ? "none" : String(uid)),
    uid,
    messageId,
    from,
    from_domain: domain || from.slice(from.lastIndexOf("@") + 1),
    ...(senderIdentity || {}),
    subject,
    date,
    time: date ? formatTime(date) : "",
    body: bodyParts.join("\n"),
    attachments: [],
    ...auth,
    imported_classification: classification,
    source: "real_scan_report",
  };
}

function hardIndicators(c, item = {}) {
  const text = [
    ...c.reasons,
    ...(Array.isArray(c.darkstar_report?.reasons) ? c.darkstar_report.reasons : []),
  ].join("\n");
  if (c.threat_type === "virus" || c.hard_intercepted === true) return true;
  if (c.darkstar_report?.threat_type === "virus" || c.darkstar_report?.quarantine_status?.attachments_blocked === true) return true;
  if (/寄件驗證失敗|未通過完整性檢查|含危險附件|寄件網域在詐騙黑名單|含可疑短網址|疑似冒用官方|From\s*與\s*Reply-To\s*網域不一致/i.test(text)) return true;
  if (/\b(?:spf|dkim|dmarc)\s*=\s*(?:fail|softfail|none|permerror|temperror)\b/i.test(text)) return true;
  for (const key of ["spf", "dkim", "dmarc"]) {
    if (typeof item[key] === "string" && ["fail", "softfail", "none", "permerror", "temperror"].includes(item[key].toLowerCase())) return true;
  }
  return false;
}

function buildSummary(emails) {
  const counts = { scam: 0, phishing: 0, virus: 0, official_verified: 0, general: 0, bank: 0, school: 0, ads: 0 };
  let intercepted = 0;
  for (const email of emails) {
    const c = email.imported_classification;
    if (c.intercepted) intercepted += 1;
    if (["scam", "phishing", "virus"].includes(c.threat_type)) counts[c.threat_type] += 1;
    if (c.official_verified) counts.official_verified += 1;
    if (["general", "bank", "school", "ads"].includes(c.category)) counts[c.category] += 1;
  }
  return { scanned_count: emails.length, intercepted_total: intercepted, counts };
}

export function validateAndParseShieldReport(rawJsonOrObject) {
  try {
    let data = rawJsonOrObject;
    if (typeof rawJsonOrObject === "string") {
      if (rawJsonOrObject.length > MAX_REPORT_BYTES || new TextEncoder().encode(rawJsonOrObject).length > MAX_REPORT_BYTES) {
        reject("INVALID_SCHEMA", "掃描回報超過 5 MB 大小限制。");
      }
      try {
        data = JSON.parse(rawJsonOrObject.replace(/^\uFEFF/, ""));
      } catch {
        reject("MALFORMED_JSON", "無法解析掃描回報：JSON 格式錯誤。");
      }
    }
    if (!isObject(data)) reject("INVALID_SCHEMA", "掃描回報格式錯誤：根資料必須是 JSON 物件。");

    let serialized;
    try {
      serialized = JSON.stringify(data);
    } catch {
      reject("INVALID_SCHEMA", "掃描回報無法序列化或包含循環參照。");
    }
    if (typeof serialized !== "string" || new TextEncoder().encode(serialized).length > MAX_REPORT_BYTES) {
      reject("INVALID_SCHEMA", "掃描回報超過 5 MB 大小限制。");
    }

    const paid = inspect(data);
    if (!Array.isArray(data.items)) reject("INVALID_SCHEMA", "掃描回報格式錯誤：缺少 items 郵件陣列。");
    if (paid || (data.paid_fallback !== undefined && data.paid_fallback !== false)) {
      reject("PAID_FALLBACK_FORBIDDEN", "掃描回報違反免費限制：paid_fallback 必須為 false。");
    }
    if (data.paid_fallback !== false) {
      reject("PAID_FALLBACK_FORBIDDEN", "掃描回報缺少 paid_fallback: false，已拒絕匯入。");
    }
    if (!Array.isArray(data.items)) reject("INVALID_SCHEMA", "掃描回報格式錯誤：缺少 items 郵件陣列。");
    if (data.items.length > MAX_ITEMS) reject("INVALID_SCHEMA", "掃描回報郵件數量超過限制。");
    if (data.schema_version !== undefined && data.schema_version !== "1.0") {
      reject("INVALID_SCHEMA", "不支援此掃描回報版本。");
    }

    const generated = optionalText(data.generated_at, "generated_at", 120);
    if (generated && Number.isNaN(new Date(generated).getTime())) {
      reject("INVALID_SCHEMA", "掃描回報的產生時間無效。");
    }
    const emails = data.items.map(normalizeItem);
    const summary = buildSummary(emails);
    if (data.summary !== undefined) {
      if (!isObject(data.summary)) reject("INVALID_SCHEMA", "掃描回報的統計資料格式錯誤。");
      for (const key of ["total_input", "skipped_read_count", "skipped_duplicate_count", "semantic_calls_made", "semantic_fallback_count"]) {
        const value = data.summary[key];
        if (value !== undefined) {
          if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
            reject("INVALID_SCHEMA", "掃描回報的統計資料格式錯誤：" + key + "。");
          }
          summary[key] = value;
        }
      }
    }
    return {
      ok: true,
      report: {
        schema_version: data.schema_version || "1.0",
        generated_at: generated,
        read_only_imap: optionalBool(data.read_only_imap, "read_only_imap"),
        paid_fallback: false,
        summary,
        emails,
      },
    };
  } catch (error) {
    if (error instanceof ReportError) return { ok: false, error: error.message, code: error.code };
    return { ok: false, error: "掃描回報格式錯誤，無法匯入。", code: "INVALID_SCHEMA" };
  }
}

function senderSet(value) {
  const out = new Set();
  let entries = [];
  if (Array.isArray(value) || value instanceof Set) entries = [...value];
  else if (value instanceof Map) entries = [...value.keys()];
  else if (isObject(value)) entries = Object.keys(value);
  for (const entry of entries) {
    const raw = typeof entry === "string" ? entry : entry?.email;
    if (typeof raw !== "string") continue;
    const text = raw.trim().toLowerCase();
    const angle = text.match(/<([^<>]+)>/);
    const address = angle ? angle[1].trim() : text;
    if (address) out.add(address);
  }
  return out;
}

export function applyUserFeedbackToImportedEmail(email, feedback = {}) {
  if (!email || !email.imported_classification) throw new Error("無效的匯入郵件。");
  const original = email.imported_classification;
  const base = JSON.parse(JSON.stringify(original));
  const from = String(email.from || "").trim().toLowerCase();
  const angle = from.match(/<([^<>]+)>/);
  const address = typeof email.sender_key === "string" && email.sender_key
    ? email.sender_key.trim().toLowerCase()
    : (angle ? angle[1].trim() : from);
  const blocked = senderSet(feedback?.blockedSenders).has(address);
  const trusted = senderSet(feedback?.trustedSenders).has(address);
  let c = base;

  if (blocked) {
    c = {
      ...base,
      category: "scam",
      category_label: CATEGORIES.scam,
      threat_type: "scam",
      risk_score: Math.max(85, base.risk_score),
      intercepted: true,
      official_verified: false,
      official_label: null,
      user_trusted: false,
      user_blocked: true,
      hard_intercepted: true,
      reasons: ["使用者手動標記為詐騙寄件者", ...base.reasons.filter((r) => r !== "使用者手動標記為詐騙寄件者")],
      recommended_action: "quarantine",
      paid_fallback: false,
    };
    c.darkstar_report = makeDarkstar(c);
    if (base.darkstar_report?.quarantine_status?.attachments_blocked) {
      c.darkstar_report.quarantine_status.attachments_blocked = true;
    }
  } else if (trusted) {
    if (hardIndicators(base, email)) {
      c.intercepted = true;
      c.user_trusted = false;
      c.official_verified = false;
      c.official_label = null;
      c.hard_intercepted = true;
      c.category = "scam";
      c.category_label = CATEGORIES.scam;
      c.recommended_action = "quarantine";
      if (!c.reasons.includes("個人信任寄件者未通過完整性檢查，不予信任")) {
        c.reasons.unshift("個人信任寄件者未通過完整性檢查，不予信任");
      }
      c.darkstar_report = makeDarkstar(c, { ...base.darkstar_report, reasons: c.reasons });
    } else {
      c = {
        ...base,
        category: base.official_verified && base.category === "bank" ? "bank" : "general",
        category_label: base.official_verified && base.category === "bank" ? CATEGORIES.bank : CATEGORIES.general,
        threat_type: "none",
        risk_score: 0,
        intercepted: false,
        user_trusted: true,
        hard_intercepted: false,
        reasons: [...base.reasons.filter((r) => r === "使用者個人信任寄件者" || r.startsWith("官方認證寄件者："))],
        recommended_action: "keep",
        paid_fallback: false,
      };
      if (!c.reasons.includes("使用者個人信任寄件者")) c.reasons.push("使用者個人信任寄件者");
      c.darkstar_report = makeDarkstar(c);
      c.darkstar_report.threat_label = "使用者個人信任寄件者";
      c.darkstar_report.summary = "使用者個人信任寄件者";
      c.darkstar_report.quarantine_status = {
        attachments_blocked: false,
        links_disabled: false,
        label: "個人信任信件：未隔離",
      };
    }
  }
  c.paid_fallback = false;
  return { ...email, imported_classification: c };
}

export function getImportedReportStorageKey(userId) {
  const user = String(userId ?? "").trim().toLowerCase();
  if (!user) throw new Error("缺少使用者識別碼。");
  return "darkstar-mail-shield-imported-report:" + encodeURIComponent(user);
}

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

function toStoredReport(report) {
  return {
    schema_version: report.schema_version,
    generated_at: report.generated_at,
    read_only_imap: report.read_only_imap,
    paid_fallback: report.paid_fallback,
    summary: report.summary,
    items: report.emails.map((email) => ({
      uid: email.uid,
      message_id: email.messageId || null,
      from_email: email.from,
      from_domain: email.from_domain,
      ...(email.sender_key ? {
        sender_key: email.sender_key,
        sender_masked: email.sender_masked,
        sender_hash: email.sender_hash,
      } : {}),
      subject_preview: email.subject,
      date: email.date,
      ...email.imported_classification,
      semantic_summary: extractStoredSummary(email),
    })),
  };
}

function extractStoredSummary(email) {
  const body = typeof email.body === "string" ? email.body : "";
  const marker = "\n語意摘要：";
  const index = body.indexOf(marker);
  return index >= 0 ? body.slice(index + marker.length) : null;
}

export function saveImportedReport(userId, parsedReport, storage) {
  try {
    const target = resolveStorage(storage);
    if (!target) return { ok: false, code: "STORAGE_UNAVAILABLE", error: "瀏覽器無法使用本機儲存空間。" };
    const report = parsedReport?.ok === true ? parsedReport.report : parsedReport;
    let input = report;
    if (report && Array.isArray(report.emails)) input = toStoredReport(report);
    const checked = validateAndParseShieldReport(input);
    if (!checked.ok) return checked;
    target.setItem(getImportedReportStorageKey(userId), JSON.stringify(toStoredReport(checked.report)));
    return { ok: true, report: checked.report };
  } catch {
    return { ok: false, code: "STORAGE_ERROR", error: "無法儲存掃描回報，請確認瀏覽器儲存空間。" };
  }
}

export function loadImportedReport(userId, storage) {
  try {
    const target = resolveStorage(storage);
    if (!target) return null;
    const raw = target.getItem(getImportedReportStorageKey(userId));
    if (raw == null) return null;
    const checked = validateAndParseShieldReport(raw);
    return checked.ok ? checked.report : null;
  } catch {
    return null;
  }
}

export function clearImportedReport(userId, storage) {
  try {
    const target = resolveStorage(storage);
    if (!target) return { ok: false, code: "STORAGE_UNAVAILABLE", error: "瀏覽器無法使用本機儲存空間。" };
    target.removeItem(getImportedReportStorageKey(userId));
    return { ok: true };
  } catch {
    return { ok: false, code: "STORAGE_ERROR", error: "無法清除已載入的掃描回報。" };
  }
}


const MAX_FEEDBACK_ENTRIES = 5000;

function safeFeedbackEntry(value) {
  if (typeof value !== "string") return "";
  const text = value.trim().toLowerCase();
  if (!text || text.length > 320) return "";
  if (/^hash:[0-9a-f]{12}@[a-z0-9\u0080-\uffff._-]+$/i.test(text)) return text;
  if (/^[^\s@<>"'*,;:\\/]+@[a-z0-9\u0080-\uffff._-]+$/i.test(text) &&
      !/[\u0000-\u001f\u007f]/.test(text) && !text.includes(String.fromCharCode(96))) return text;
  return "";
}

export function validateAndParseFeedbackBackup(rawJsonOrObject) {
  try {
    let data = rawJsonOrObject;
    if (typeof data === "string") {
      if (data.length > MAX_REPORT_BYTES || new TextEncoder().encode(data).length > MAX_REPORT_BYTES) {
        reject("INVALID_SCHEMA", "信任名單備份超過 5 MB 大小限制。");
      }
      try {
        data = JSON.parse(data.replace(/^\uFEFF/, ""));
      } catch {
        reject("MALFORMED_JSON", "無法解析信任名單備份：JSON 格式錯誤。");
      }
    }
    if (!isObject(data)) reject("INVALID_SCHEMA", "信任名單備份格式錯誤：必須是 JSON 物件。");

    let serialized;
    try { serialized = JSON.stringify(data); } catch {
      reject("INVALID_SCHEMA", "信任名單備份無法序列化或包含循環參照。");
    }
    if (typeof serialized !== "string" || new TextEncoder().encode(serialized).length > MAX_REPORT_BYTES) {
      reject("INVALID_SCHEMA", "信任名單備份超過 5 MB 大小限制。");
    }

    const paid = inspect(data);
    if (paid || data.paid_fallback !== false) {
      reject("PAID_FALLBACK_FORBIDDEN", "信任名單備份違反免費限制：paid_fallback 必須為 false。");
    }
    if (data.kind !== "mail_shield_feedback_backup") {
      reject("INVALID_SCHEMA", "檔案不是信箱衛士的信任名單備份。");
    }
    if (data.schema_version !== undefined && data.schema_version !== "1.0") {
      reject("INVALID_SCHEMA", "不支援此信任名單備份版本。");
    }

    const parseList = (value, name) => {
      if (!Array.isArray(value) || value.length > MAX_FEEDBACK_ENTRIES) {
        reject("INVALID_SCHEMA", "信任名單備份欄位格式錯誤或數量過多：" + name + "。");
      }
      const out = new Set();
      for (const entry of value) {
        const normalized = safeFeedbackEntry(entry);
        if (!normalized) reject("INVALID_SCHEMA", "信任名單備份包含無效的寄件者：" + name + "。");
        out.add(normalized);
      }
      return [...out];
    };
    const blockedSenders = parseList(data.blockedSenders, "blockedSenders");
    const blocked = new Set(blockedSenders);
    const trustedSenders = parseList(data.trustedSenders, "trustedSenders").filter((entry) => !blocked.has(entry));

    const sourceCorrections = data.corrections === undefined ? [] : data.corrections;
    if (!Array.isArray(sourceCorrections) || sourceCorrections.length > MAX_FEEDBACK_ENTRIES) {
      reject("INVALID_SCHEMA", "信任名單備份的修正紀錄格式錯誤或數量過多。");
    }
    const corrections = [];
    const seen = new Set();
    for (const correction of sourceCorrections) {
      if (!isObject(correction)) reject("INVALID_SCHEMA", "信任名單備份包含無效的修正紀錄。");
      const email = safeFeedbackEntry(correction.email);
      if (!email || !["trust", "block"].includes(correction.action) ||
          typeof correction.at !== "string" || correction.at.length > 64 ||
          Number.isNaN(new Date(correction.at).getTime())) {
        reject("INVALID_SCHEMA", "信任名單備份包含無效的修正紀錄。");
      }
      const key = JSON.stringify([email, correction.action, correction.at]);
      if (!seen.has(key)) {
        seen.add(key);
        corrections.push({ email, action: correction.action, at: correction.at });
      }
    }

    let exported_at = null;
    if (data.exported_at != null) {
      if (typeof data.exported_at !== "string" || data.exported_at.length > 64 || Number.isNaN(new Date(data.exported_at).getTime())) {
        reject("INVALID_SCHEMA", "信任名單備份的匯出時間無效。");
      }
      exported_at = data.exported_at;
    }
    return { ok: true, backup: { trustedSenders, blockedSenders, corrections, exported_at, paid_fallback: false } };
  } catch (error) {
    if (error instanceof ReportError) {
      return {
        ok: false,
        code: error.code,
        error: error.code === "SECRET_DETECTED"
          ? "信任名單備份含有疑似密碼、API 金鑰或權杖，已拒絕處理。"
          : error.message,
      };
    }
    return { ok: false, code: "INVALID_SCHEMA", error: "信任名單備份格式錯誤，無法匯入。" };
  }
}

export function exportFeedbackBackup(userId, feedback = {}) {
  if (!String(userId ?? "").trim()) throw new Error("缺少使用者識別碼。");
  if (!isObject(feedback)) throw new Error("信任名單格式錯誤。");
  const candidate = {
    schema_version: "1.0",
    kind: "mail_shield_feedback_backup",
    exported_at: new Date().toISOString(),
    paid_fallback: false,
    trustedSenders: feedback.trustedSenders ?? [],
    blockedSenders: feedback.blockedSenders ?? [],
    corrections: feedback.corrections ?? [],
  };
  const checked = validateAndParseFeedbackBackup(candidate);
  if (!checked.ok) throw new Error(checked.error);
  return {
    schema_version: "1.0",
    kind: "mail_shield_feedback_backup",
    exported_at: checked.backup.exported_at,
    paid_fallback: false,
    trustedSenders: checked.backup.trustedSenders,
    blockedSenders: checked.backup.blockedSenders,
    corrections: checked.backup.corrections,
  };
}

export function formatFeedbackSenderLabel(senderKey, masked = "") {
  const key = String(senderKey ?? "");
  if (!key.startsWith("hash:")) return key;
  const at = key.indexOf("@");
  const hash = key.slice(5, at >= 0 ? at : undefined);
  const domain = at >= 0 ? key.slice(at + 1) : "";
  const display = masked || ("***@" + domain);
  return display + "（識別碼 " + hash.slice(0, 6) + "）";
}
