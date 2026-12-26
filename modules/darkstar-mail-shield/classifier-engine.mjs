// Dark Star AI Mail Shield classifier. Pure ES module, no dependencies.
// Works in browsers and Node.js. Never logs raw app passwords. paid_fallback is always false.

const CATEGORY_LABELS = Object.freeze({
  scam: "疑似詐騙／釣魚",
  bank: "銀行通知",
  school: "學校通知",
  ads: "廣告／垃圾郵件",
  general: "一般重要信件",
});

const SHORTENERS = Object.freeze([
  "bit.ly", "tinyurl.com", "t.co", "reurl.cc", "is.gd", "rb.gy", "shorturl.at", "cutt.ly", "ow.ly",
]);

const DEFAULT_SCAM_DOMAINS = Object.freeze([
  "secure-login-verify.example",
  "account-suspend-alert.example",
  "bank-safe-account.example",
  "parcel-redelivery-fee.example",
]);

const DANGEROUS_EXT = Object.freeze([
  "exe", "scr", "zip", "bat", "js", "vbs", "iso", "apk", "docm", "cmd", "msi", "jar", "ps1",
]);

const URGENT_PHRASES = Object.freeze([
  "立即匯款", "立刻匯款", "帳號將停權", "帳號將被停權", "點擊驗證", "解除分期", "安全帳戶", "atm操作", "atm 操作",
  "立即汇款", "账号将停权", "点击验证", "解除分期", "安全账户",
  "urgent wire", "verify immediately", "account suspended", "wire transfer immediately", "confirm your password",
]);

const BANK_PHRASES = Object.freeze(["銀行", "银行", "bank", "對帳單", "对账单", "轉帳通知", "存款", "信用卡帳單", "statement"]);
const SCHOOL_PHRASES = Object.freeze(["學校", "学校", "school", "成績", "成绩", "家長", "家长", "課程", "课程", "教務", "導師"]);
const ADS_PHRASES = Object.freeze(["unsubscribe", "取消訂閱", "取消订阅", "限時優惠", "限时优惠", "促銷", "促销", "廣告", "广告", "newsletter", "% off", "折扣"]);


export function getDefaultAccountBinding(userId) {
  const id = String(userId ?? "").trim().toLowerCase();
  if (id !== "n_950143@hotmail.com") return null;
  return {
    provider: "gmail",
    email_address: "lingyihao7@gmail.com",
    imap_host: "imap.gmail.com",
    imap_port: 993,
    is_founder_default: true,
    status_label: "已連結至開創者暗星信箱 lingyihao7@gmail.com",
    password_protected: true,
  };
}

export function normalizeAppPassword(raw) {
  return String(raw ?? "").replace(/\s+/g, "");
}

export function validateAppPassword(raw) {
  const normalized = normalizeAppPassword(raw);
  const normalizedLength = normalized.length;
  const valid = /^[A-Za-z0-9]{16}$/.test(normalized);
  let error = null;
  if (!normalized) error = "EMPTY";
  else if (!/^[A-Za-z0-9]+$/.test(normalized)) error = "INVALID_CHARACTERS";
  else if (normalizedLength < 16) error = "TOO_SHORT";
  else if (normalizedLength > 16) error = "TOO_LONG";
  const maskedPreview = valid ? "****************" : "";
  return { valid, normalizedLength, maskedPreview, error: valid ? null : error };
}

function textOf(value) {
  return String(value ?? "");
}

function lower(value) {
  return textOf(value).toLowerCase();
}

export function extractEmailAddress(value) {
  const text = textOf(value);
  const angle = text.match(/<([^>]+)>/);
  const raw = angle ? angle[1] : text;
  const found = raw.match(/[^\s<>"',;]+@[^\s<>"',;]+/);
  return found ? found[0].trim().toLowerCase() : "";
}

export function domainOf(value) {
  const email = extractEmailAddress(value) || lower(value).trim();
  const at = email.lastIndexOf("@");
  if (at >= 0) return email.slice(at + 1).replace(/[>\s].*$/, "");
  return email.replace(/^https?:\/\//, "").split("/")[0].split(":")[0];
}

function authResult(email) {
  const blob = lower([
    email?.authenticationResults,
    email?.auth,
    email?.headers?.["authentication-results"],
    email?.spf,
    email?.dkim,
    email?.dmarc,
  ].filter(Boolean).join(" "));
  const flags = [];
  for (const key of ["spf", "dkim", "dmarc"]) {
    const direct = lower(email?.[key]);
    const match = blob.match(new RegExp(key + "\\s*=\\s*([a-z]+)"));
    const result = direct || (match ? match[1] : "");
    if (result === "fail" || result === "softfail" || result === "none") flags.push(key + "=" + result);
  }
  return flags;
}

function urlsOf(email) {
  const text = [email?.body, email?.html, email?.subject].map(textOf).join("\n");
  const found = text.match(/https?:\/\/[^\s<>"']+/gi) || [];
  if (Array.isArray(email?.urls)) found.push(...email.urls.map(textOf));
  return found;
}

function hostOfUrl(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return lower(url).replace(/^https?:\/\//, "").split("/")[0];
  }
}

function attachmentsOf(email) {
  const list = Array.isArray(email?.attachments) ? email.attachments : [];
  return list.map((item) => (typeof item === "string" ? item : textOf(item?.filename || item?.name)));
}

function extensionsOf(filename) {
  const parts = lower(filename).split(".").filter(Boolean);
  return parts.slice(1);
}

function includesAny(haystack, phrases) {
  const text = lower(haystack);
  return phrases.filter((phrase) => text.includes(lower(phrase)));
}

function clampScore(n) {
  return Math.max(0, Math.min(100, Math.round(n)));
}

function recommendedFor(category) {
  if (category === "scam") return "quarantine";
  if (category === "ads") return "trash_pending_confirm";
  return "keep";
}

export const OFFICIAL_TRUSTED_SENDERS = Object.freeze({
  "einvoice@einvoice.nat.gov.tw": Object.freeze({
    label: "財政部電子發票官方信箱",
    org: "財政部電子發票整合服務平台",
  }),
});

const STRICT_EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

function normalizeTrustedEmail(value) {
  const text = textOf(value).trim().toLowerCase();
  return STRICT_EMAIL.test(text) ? text : "";
}

function exactSenderEmail(value) {
  const text = textOf(value).trim();
  if (!text) return "";
  const bare = normalizeTrustedEmail(text);
  if (bare) return bare;
  const match = text.match(/^([^<>]*)<([^<>]+)>$/);
  if (!match) return "";
  if ((text.match(/@/g) || []).length !== 1) return "";
  return normalizeTrustedEmail(match[2]);
}

function trustedEntry(value) {
  if (value && typeof value === "object") {
    return {
      label: textOf(value.label).trim() || "官方認證寄件者",
      org: textOf(value.org).trim(),
    };
  }
  return { label: textOf(value).trim() || "官方認證寄件者", org: "" };
}

function mergedTrustedSenders(extension) {
  const merged = new Map();
  for (const [email, entry] of Object.entries(OFFICIAL_TRUSTED_SENDERS)) {
    merged.set(email, trustedEntry(entry));
  }
  const add = (email, entry) => {
    const key = normalizeTrustedEmail(email);
    if (key && !merged.has(key)) merged.set(key, trustedEntry(entry));
  };
  if (Array.isArray(extension)) {
    for (const item of extension) {
      if (typeof item === "string") add(item, "官方認證寄件者");
      else if (item && typeof item === "object") add(item.email, item);
    }
  } else if (extension instanceof Map) {
    for (const [email, entry] of extension) add(email, entry);
  } else if (extension && typeof extension === "object") {
    for (const [email, entry] of Object.entries(extension)) add(email, entry);
  }
  return merged;
}

function hasRecordedAuthFailure(email) {
  const blob = lower([
    email?.authenticationResults,
    email?.auth,
    email?.headers?.["authentication-results"],
  ].filter(Boolean).join(" "));
  return /\b(?:spf|dkim|dmarc)\s*=\s*(?:fail|softfail|none|permerror|temperror)\b/.test(blob);
}

function impersonatesOfficialSender(rawFrom, sender, trusted) {
  const raw = lower(rawFrom);
  const senderDomain = sender.includes("@") ? sender.slice(sender.lastIndexOf("@") + 1) : "";
  const compact = (value) => value.replace(/[^a-z0-9]/g, "");
  for (const [trustedEmail, entry] of trusted) {
    if (sender === trustedEmail) continue;
    const trustedDomain = trustedEmail.slice(trustedEmail.lastIndexOf("@") + 1);
    if (raw.includes(trustedEmail)) return true;
    if (senderDomain && senderDomain !== trustedDomain) {
      if (senderDomain.includes(trustedDomain)) return true;
      const compactTrusted = compact(trustedDomain);
      if (compactTrusted.length >= 8 && compact(senderDomain).includes(compactTrusted)) return true;
      // A lookalike may replace the final TLD separator, e.g. einvoice-nat-gov-tw.example.
      const stem = compact(trustedDomain.split(".").slice(0, -1).join(""));
      if (stem.length >= 10 && compact(senderDomain).includes(stem)) return true;
    }
    const display = raw.replace(/<[^<>]*>/g, " ");
    for (const name of [entry.label, entry.org]) {
      if (name && name !== "官方認證寄件者" && display.includes(lower(name))) return true;
    }
  }
  return false;
}

export function classifyEmail(email = {}, options = {}) {
  const base = classifyEmailBase(email, options);
  const rawFrom = email?.from || email?.fromAddress || "";
  const fromEmail = exactSenderEmail(rawFrom);
  const trusted = mergedTrustedSenders(options?.trustedSenders);
  const entry = fromEmail ? trusted.get(fromEmail) : null;

  const fromDomain = fromEmail ? fromEmail.slice(fromEmail.lastIndexOf("@") + 1) : "";
  const replyRaw = email?.replyTo || email?.reply_to || "";
  const replyDomain = replyRaw ? domainOf(replyRaw) : "";
  const replyMismatch = Boolean(replyRaw && (!replyDomain || replyDomain !== fromDomain));
  const alternate = email?.from && email?.fromAddress ? exactSenderEmail(email.fromAddress) : fromEmail;
  const senderConflict = Boolean(email?.from && email?.fromAddress && alternate !== fromEmail);

  const blacklist = new Set([
    ...DEFAULT_SCAM_DOMAINS,
    ...(Array.isArray(options?.scamDomains) ? options.scamDomains.map(lower) : []),
  ]);
  const urlHosts = urlsOf(email).map(hostOfUrl);
  const blacklisted = blacklist.has(fromDomain) || urlHosts.some((host) => blacklist.has(host));
  const shortened = urlHosts.some((host) => SHORTENERS.includes(host));
  const dangerous = attachmentsOf(email).some((name) =>
    extensionsOf(name).some((ext) => DANGEROUS_EXT.includes(ext) || EXEC_EXT.has(ext) || MACRO_EXT.has(ext))
  );
  const authFailed = authResult(email).length > 0 || hasRecordedAuthFailure(email);

  if (entry && !authFailed && !replyMismatch && !senderConflict && !dangerous && base.threat_type !== "virus" && !blacklisted && !shortened) {
    const reasons = ["官方認證寄件者：" + entry.label + "（通過寄件驗證且無危險附件）"];
    return {
      ...base,
      category: "general",
      category_label: CATEGORY_LABELS.general,
      risk_score: 0,
      reasons,
      recommended_action: "keep",
      paid_fallback: false,
      threat_type: "none",
      intercepted: false,
      official_verified: true,
      official_label: entry.label,
      darkstar_report: {
        threat_type: "none",
        threat_label: "官方認證寄件者",
        risk_score: 0,
        summary: reasons[0],
        reasons: reasons.slice(),
        quarantine_status: {
          attachments_blocked: false,
          links_disabled: false,
          label: "官方認證信件：未隔離",
        },
        paid_fallback: false,
      },
    };
  }

  const impersonation = !entry && impersonatesOfficialSender(rawFrom, fromEmail, trusted);
  if (entry || impersonation) {
    const reasons = base.reasons.slice();
    const reason = entry
      ? "官方寄件者未通過完整性檢查，不予認證"
      : "疑似冒用官方寄件者或仿冒官方網域";
    if (!reasons.includes(reason)) reasons.push(reason);
    let threat_type = base.threat_type;
    if (threat_type === "none") threat_type = dangerous ? "virus" : "phishing";
    const risk_score = clampScore(Math.max(base.risk_score, 70));
    return {
      ...base,
      category: "scam",
      category_label: CATEGORY_LABELS.scam,
      risk_score,
      reasons,
      recommended_action: "quarantine",
      paid_fallback: false,
      threat_type,
      intercepted: true,
      official_verified: false,
      official_label: null,
      darkstar_report: {
        threat_type,
        threat_label: THREAT_LABELS[threat_type],
        risk_score,
        summary: THREAT_LABELS[threat_type] + "，風險分 " + risk_score + "/100",
        reasons: reasons.slice(),
        quarantine_status: {
          attachments_blocked: threat_type === "virus" || dangerous || base.darkstar_report.quarantine_status.attachments_blocked,
          links_disabled: true,
          label: "已隔離：未下載附件／未點擊連結",
        },
        paid_fallback: false,
      },
    };
  }

  return { ...base, official_verified: false, official_label: null };
}

function classifyEmailBase(email = {}, options = {}) {
  const reasons = [];
  let score = 0;
  const fromDomain = domainOf(email.from || email.fromAddress || "");
  const replyDomain = domainOf(email.replyTo || email.reply_to || "");
  const authFlags = authResult(email);
  if (authFlags.length) {
    score += 40;
    reasons.push("寄件驗證失敗：" + authFlags.join("、"));
  }
  if (fromDomain && replyDomain && fromDomain !== replyDomain) {
    score += 30;
    reasons.push("From 與 Reply-To 網域不一致");
  }
  const blacklist = new Set([
    ...DEFAULT_SCAM_DOMAINS,
    ...(Array.isArray(options.scamDomains) ? options.scamDomains.map(lower) : []),
  ]);
  if (fromDomain && blacklist.has(fromDomain)) {
    score += 45;
    reasons.push("寄件網域在詐騙黑名單");
  }
  const shortenerHits = [];
  for (const url of urlsOf(email)) {
    const host = hostOfUrl(url);
    if (SHORTENERS.includes(host)) shortenerHits.push(host);
  }
  if (shortenerHits.length) {
    score += 20;
    reasons.push("含可疑短網址：" + [...new Set(shortenerHits)].join("、"));
  }
  const dangerous = [];
  for (const name of attachmentsOf(email)) {
    const exts = extensionsOf(name);
    if (exts.some((ext) => DANGEROUS_EXT.includes(ext))) dangerous.push(exts.join("."));
  }
  if (dangerous.length) {
    score += 25;
    reasons.push("含危險附件：" + dangerous.join("、"));
  }
  const content = [email.subject, email.body, email.html].map(textOf).join("\n");
  const urgent = includesAny(content, URGENT_PHRASES);
  if (urgent.length) {
    score += 25;
    reasons.push("含緊急匯款或驗證話術");
  }

  const risk_score = clampScore(score);
  let category = "general";
  if (risk_score >= 40 || blacklist.has(fromDomain) || (authFlags.length && replyDomain && fromDomain !== replyDomain)) {
    category = "scam";
  } else if (includesAny(content + " " + fromDomain, BANK_PHRASES).length) {
    category = "bank";
  } else if (includesAny(content + " " + fromDomain, SCHOOL_PHRASES).length) {
    category = "school";
  } else if (includesAny(content, ADS_PHRASES).length) {
    category = "ads";
  }

  let recommended_action = recommendedFor(category);
  if (recommended_action === "permanent_delete") recommended_action = "quarantine";

  const threat = detectThreat(email, {
    category,
    reasons,
    dangerous,
    shortenerHits,
    blacklisted: Boolean(fromDomain && blacklist.has(fromDomain)),
    replyMismatch: Boolean(fromDomain && replyDomain && fromDomain !== replyDomain),
    content,
  });
  if (threat.threat_type !== "none") category = "scam";
  recommended_action = recommendedFor(category);

  return {
    category,
    category_label: CATEGORY_LABELS[category],
    risk_score,
    reasons,
    recommended_action,
    paid_fallback: false,
    ai_summary: null,
    threat_type: threat.threat_type,
    intercepted: threat.intercepted,
    darkstar_report: threat.report(risk_score, reasons),
  };
}

const EXEC_EXT = new Set(["exe", "scr", "bat", "cmd", "js", "vbs", "hta", "ps1", "apk", "iso", "msi"]);
const MACRO_EXT = new Set(["docm", "xlsm", "pptm"]);
const ARCHIVE_EXT = new Set(["zip", "rar", "7z"]);
const ARCHIVE_LURES = ["解壓縮", "密碼", "開啟執行", "檢視發票壓縮檔", "extract and run", "extract", "run"];
const PHISH_PHRASES = ["登入", "登录", "驗證碼", "验证码", "otp", "password", "密碼", "點擊驗證", "点击验证", "帳號將停權", "account suspended", "verify immediately", "verify your account", "login"];
const SCAM_PHRASES = ["立即匯款", "立刻匯款", "立即汇款", "解除分期", "安全帳戶", "安全账户", "atm操作", "atm 操作", "中獎", "中奖", "urgent wire", "wire transfer", "匯款"];

const THREAT_LABELS = {
  virus: "☣️ 病毒／惡意附件郵件",
  phishing: "🎣 釣魚郵件",
  scam: "🚨 詐騙郵件",
  none: "未攔截",
};

function detectThreat(email, ctx) {
  const names = attachmentsOf(email);
  let virus = false;
  let attachmentsBlocked = false;
  const lure = includesAny(ctx.content, ARCHIVE_LURES).length > 0;
  for (const name of names) {
    const exts = extensionsOf(name);
    const last = exts[exts.length - 1] || "";
    const doubleExec = exts.length >= 2 && (EXEC_EXT.has(last) || MACRO_EXT.has(last));
    if (exts.some((ext) => EXEC_EXT.has(ext) || MACRO_EXT.has(ext)) || doubleExec) {
      virus = true;
      attachmentsBlocked = true;
    }
    if (exts.some((ext) => ARCHIVE_EXT.has(ext)) && lure) {
      virus = true;
      attachmentsBlocked = true;
    }
  }
  const scamHit = includesAny(ctx.content, SCAM_PHRASES).length > 0 || ctx.blacklisted;
  const phishHit = includesAny(ctx.content, PHISH_PHRASES).length > 0 || ctx.shortenerHits.length > 0 || ctx.replyMismatch;
  let threat_type = "none";
  if (virus) threat_type = "virus";
  else if (scamHit) threat_type = "scam";
  else if (phishHit && ctx.category === "scam") threat_type = "phishing";
  else if (phishHit && (ctx.shortenerHits.length || ctx.replyMismatch || includesAny(ctx.content, ["登入", "驗證碼", "otp", "login", "password"]).length)) threat_type = "phishing";
  const intercepted = threat_type !== "none";
  return {
    threat_type,
    intercepted,
    report(risk_score, reasons) {
      return {
        threat_type,
        threat_label: THREAT_LABELS[threat_type],
        risk_score,
        summary: intercepted ? THREAT_LABELS[threat_type] + "，風險分 " + risk_score + "/100" : "未攔截",
        reasons: reasons.slice(),
        quarantine_status: {
          attachments_blocked: threat_type === "virus" || attachmentsBlocked,
          links_disabled: threat_type === "phishing" || threat_type === "scam",
          label: "已隔離：未下載附件／未點擊連結",
        },
        paid_fallback: false,
      };
    },
  };
}

function localSummary(email, classification) {
  const label = classification?.category_label || "一般重要信件";
  const score = Number.isInteger(classification?.risk_score) ? classification.risk_score : 0;
  return "本機摘要：" + label + "，風險分數 " + score + "。未呼叫外部模型。";
}

export async function summarizeWithFreeAi(email = {}, options = {}) {
  if (options.paid_fallback) {
    return { ok: false, code: "PAID_FALLBACK_REJECTED", ai_summary: null, paid_fallback: false };
  }
  const classification = options.classification ?? classifyEmail(email, options);
  if (typeof options.adapter === "function") {
    const result = await options.adapter({ email, classification, paid_fallback: false });
    if (result && result.paid_fallback === true) {
      return { ok: false, code: "PAID_FALLBACK_REJECTED", ai_summary: null, paid_fallback: false };
    }
    const summary = typeof result === "string" ? result : textOf(result?.summary || result?.output || "");
    return { ok: true, ai_summary: summary || localSummary(email, classification), paid_fallback: false };
  }
  return { ok: true, ai_summary: localSummary(email, classification), paid_fallback: false, source: "local" };
}

export function createTwoStepDeleteGuard() {
  let pending = null;
  const trashed = new Set();

  function requestMoveToTrash(selectedIds) {
    const ids = Array.isArray(selectedIds) ? selectedIds.map(String).filter(Boolean) : [];
    if (!ids.length) {
      pending = null;
      return { ok: false, code: "STEP1_SELECTION_REQUIRED", permanent_delete: false };
    }
    const confirmationToken = "confirm_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
    pending = { ids: ids.slice(), confirmationToken };
    return {
      ok: true,
      step: 1,
      selectedCount: ids.length,
      confirmationToken,
      permanent_delete: false,
      note: "僅移至垃圾桶，不會永久刪除",
    };
  }

  function confirmMoveToTrash(input = {}) {
    if (!pending) return { ok: false, code: "STEP1_REQUIRED", permanent_delete: false };
    if (input.confirmed !== true) return { ok: false, code: "STEP2_CONFIRMATION_REQUIRED", permanent_delete: false };
    if (!input.confirmationToken || input.confirmationToken !== pending.confirmationToken) {
      return { ok: false, code: "STEP2_TOKEN_MISMATCH", permanent_delete: false };
    }
    const ids = pending.ids.slice();
    for (const id of ids) trashed.add(id);
    pending = null;
    return {
      ok: true,
      status: "moved_to_trash",
      movedIds: ids,
      recoverable: true,
      permanent_delete: false,
    };
  }

  return {
    requestMoveToTrash,
    confirmMoveToTrash,
    listTrash() { return [...trashed]; },
  };
}

export function requestMoveToTrash(guard, selectedIds) {
  return guard.requestMoveToTrash(selectedIds);
}

export function confirmMoveToTrash(guard, input) {
  return guard.confirmMoveToTrash(input);
}

function stripPhoneLike(value) {
  return textOf(value).replace(/\+?\d[\d\-\s]{6,}\d/g, "");
}

export function buildAnonymizedScamSignal(email = {}, classification = null, reportedThreatType = null) {
  const result = classification ?? classifyEmail(email);
  const senderDomain = domainOf(email.from || email.fromAddress || "");
  const replyDomain = domainOf(email.replyTo || email.reply_to || "") || null;
  const attachmentExtensions = [];
  for (const name of attachmentsOf(email)) {
    for (const ext of extensionsOf(name)) {
      if (DANGEROUS_EXT.includes(ext) && !attachmentExtensions.includes(ext)) attachmentExtensions.push(ext);
    }
  }
  const shortenerDomains = [];
  for (const url of urlsOf(email)) {
    const host = hostOfUrl(url);
    if (SHORTENERS.includes(host) && !shortenerDomains.includes(host)) shortenerDomains.push(host);
  }
  const signal = {
    sender_domain: senderDomain,
    reply_to_domain: replyDomain && replyDomain !== senderDomain ? replyDomain : replyDomain,
    rule_flags: (result.reasons || []).map((reason) => stripPhoneLike(reason)),
    attachment_extensions: attachmentExtensions,
    shortener_domains: shortenerDomains,
    risk_score: result.risk_score ?? 0,
    category: result.category ?? "general",
    threat_type: ["scam", "phishing", "virus"].includes(reportedThreatType)
      ? reportedThreatType
      : (["scam", "phishing", "virus"].includes(result.threat_type) ? result.threat_type : "scam"),
    paid_fallback: false,
  };
  return signal;
}


// Dark Star reply and compose policy. Offline only; never sends mail.
const MAIL_REPLY_MODES = ["draft_only", "allowlist_auto_reply", "disabled"];
const issuedComposeDrafts = new WeakMap();
const issuedReplyDrafts = new WeakMap();

function mailAutomationEmail(value) {
  const text = String(value ?? "").trim().toLowerCase();
  const angle = text.match(/<([^<>]+)>/);
  const candidate = (angle ? angle[1] : text).trim();
  return /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(candidate) ? candidate : "";
}

function automationToken(prefix) {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function singleLine(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}

export function getDefaultMailAutomationSettings(userId) {
  const isFounder = String(userId ?? "").trim().toLowerCase() === "n_950143@hotmail.com";
  return {
    reply_mode: "draft_only",
    reply_allowlist: isFounder ? ["n_950143@hotmail.com"] : [],
    allow_compose_send: false,
    paid_fallback: false,
  };
}

export function normalizeMailAutomationSettings(raw, userId) {
  const defaults = getDefaultMailAutomationSettings(userId);
  const source = raw && typeof raw === "object" ? raw : {};
  const reply_mode = MAIL_REPLY_MODES.includes(source.reply_mode) ? source.reply_mode : "draft_only";
  let reply_allowlist = defaults.reply_allowlist.slice();
  if (Array.isArray(source.reply_allowlist) || typeof source.reply_allowlist === "string") {
    const parts = Array.isArray(source.reply_allowlist)
      ? source.reply_allowlist
      : source.reply_allowlist.split(/[,，\n\r]+/);
    reply_allowlist = [...new Set(parts.map((item) => String(item ?? "").trim().toLowerCase()).filter((item) => item && mailAutomationEmail(item) === item))];
  } else if (source.reply_allowlist != null) {
    reply_allowlist = [];
  }
  const allow = source.allow_compose_send;
  const allow_compose_send = allow === true || allow === "true" || allow === 1;
  return { reply_mode, reply_allowlist, allow_compose_send, paid_fallback: false };
}

export function evaluateDarkstarReplyPolicy(email, classification, settings) {
  if (
    classification?.intercepted === true ||
    ["scam", "phishing", "virus"].includes(classification?.threat_type) ||
    classification?.category === "scam"
  ) {
    return {
      allowed: false,
      action: "blocked_high_risk",
      reason: "高風險威脅信件禁止回覆",
      threat_type: classification?.threat_type ?? "scam",
      paid_fallback: false,
    };
  }
  const mode = MAIL_REPLY_MODES.includes(settings?.reply_mode) ? settings.reply_mode : "draft_only";
  if (mode === "disabled") {
    return { allowed: false, action: "disabled", reason: "已關閉暗星回信（只做防詐檢測與分類）", paid_fallback: false };
  }
  if (mode === "draft_only") {
    return { allowed: true, action: "draft_only", requires_user_confirm: true, paid_fallback: false };
  }
  const sender = mailAutomationEmail(email?.fromAddress || email?.from || "");
  const list = Array.isArray(settings?.reply_allowlist)
    ? settings.reply_allowlist.map((item) => String(item ?? "").trim().toLowerCase())
    : [];
  if (sender && list.includes(sender)) {
    return { allowed: true, action: "auto_reply_allowlisted", requires_user_confirm: false, paid_fallback: false };
  }
  return {
    allowed: true,
    action: "draft_only_non_allowlist",
    requires_user_confirm: true,
    reason: "寄件者不在信任白名單，僅允許擬草稿確認後再寄",
    paid_fallback: false,
  };
}

export function createDarkstarReplyDraft(email = {}, classification = null, settings = {}, options = {}) {
  const policy = evaluateDarkstarReplyPolicy(email, classification, settings);
  if (!policy.allowed) {
    return { ok: false, blocked: true, reason: policy.reason, paid_fallback: false };
  }
  // Recheck the actual message so a stale or missing classification cannot unlock a threat.
  if (email && (email.from || email.fromAddress || email.subject || email.body || email.attachments)) {
    const fresh = evaluateDarkstarReplyPolicy(email, classifyEmail(email), settings);
    if (fresh.action === "blocked_high_risk") {
      return { ok: false, blocked: true, reason: fresh.reason, paid_fallback: false };
    }
  }
  const original = singleLine(email?.subject).replace(/^(?:re\s*[:：]\s*)+/i, "");
  const subject = "Re: " + (original || "（無主旨）");
  const to = mailAutomationEmail(email?.fromAddress || email?.from || "");
  const note = singleLine(options?.note);
  const body_preview = [
    "您好：",
    "",
    "已收到您的來信「" + (original || "（無主旨）") + "」。",
    note || "謝謝您的訊息，我會再與您聯繫。",
    "",
    "暗星",
  ].join("\n");
  const draft = {
    ok: true,
    kind: "reply",
    mode: policy.action,
    to,
    subject,
    body_preview,
    confirmation_token: automationToken("reply_"),
    requires_user_confirm: true,
    paid_fallback: false,
  };
  issuedReplyDrafts.set(draft, { token: draft.confirmation_token, email, classification });
  return draft;
}

export function confirmDarkstarReply(draft, confirmation = {}, settings = {}) {
  const issued = draft && typeof draft === "object" ? issuedReplyDrafts.get(draft) : null;
  if (!issued) return { ok: false, code: "PREVIEW_REQUIRED", paid_fallback: false };
  const policy = evaluateDarkstarReplyPolicy(issued.email, issued.classification, settings);
  if (!policy.allowed) return { ok: false, blocked: true, reason: policy.reason, paid_fallback: false };
  if (confirmation?.confirmed !== true) return { ok: false, code: "CONFIRMATION_REQUIRED", paid_fallback: false };
  if (!confirmation.confirmationToken || confirmation.confirmationToken !== issued.token || draft.confirmation_token !== issued.token) {
    return { ok: false, code: "CONFIRMATION_TOKEN_MISMATCH", paid_fallback: false };
  }
  issuedReplyDrafts.delete(draft);
  return {
    ok: true,
    status: "queued_for_send_preview",
    sent: false,
    to: draft.to,
    subject: draft.subject,
    body_preview: draft.body_preview,
    paid_fallback: false,
  };
}

export function createComposePreviewDraft(input = {}, settings = {}) {
  if (settings?.allow_compose_send !== true) {
    return { ok: false, code: "COMPOSE_DISABLED", paid_fallback: false };
  }
  const rawTo = String(input?.to ?? "").trim();
  const to = mailAutomationEmail(rawTo);
  if (!to || to !== rawTo.toLowerCase()) return { ok: false, code: "INVALID_RECIPIENT", paid_fallback: false };
  const subject = singleLine(input?.subject);
  if (!subject) return { ok: false, code: "SUBJECT_REQUIRED", paid_fallback: false };
  const brief = String(input?.brief ?? "").trim();
  if (!brief) return { ok: false, code: "BRIEF_REQUIRED", paid_fallback: false };
  const draft = {
    ok: true,
    kind: "compose",
    status: "preview_ready",
    to,
    subject,
    body_preview: ["您好：", "", brief, "", "暗星"].join("\n"),
    confirmation_token: automationToken("compose_"),
    requires_user_confirm: true,
    paid_fallback: false,
  };
  issuedComposeDrafts.set(draft, {
    token: draft.confirmation_token,
    to: draft.to,
    subject: draft.subject,
    body_preview: draft.body_preview,
  });
  return draft;
}

export function confirmComposeSend(pendingDraft, confirmation = {}, settings = {}) {
  if (settings?.allow_compose_send !== true) {
    return { ok: false, code: "COMPOSE_DISABLED", paid_fallback: false };
  }
  const issued = pendingDraft && typeof pendingDraft === "object" ? issuedComposeDrafts.get(pendingDraft) : null;
  if (!issued || pendingDraft.ok !== true || pendingDraft.status !== "preview_ready") {
    return { ok: false, code: "PREVIEW_REQUIRED", paid_fallback: false };
  }
  if (confirmation?.confirmed !== true) {
    return { ok: false, code: "CONFIRMATION_REQUIRED", paid_fallback: false };
  }
  if (
    !confirmation.confirmationToken ||
    confirmation.confirmationToken !== issued.token ||
    pendingDraft.confirmation_token !== issued.token
  ) {
    return { ok: false, code: "CONFIRMATION_TOKEN_MISMATCH", paid_fallback: false };
  }
  if (pendingDraft.to !== issued.to || pendingDraft.subject !== issued.subject || pendingDraft.body_preview !== issued.body_preview) {
    return { ok: false, code: "PREVIEW_CHANGED", paid_fallback: false };
  }
  const body = typeof confirmation.body_preview === "string" ? confirmation.body_preview.trim() : issued.body_preview;
  if (!body) return { ok: false, code: "BODY_REQUIRED", paid_fallback: false };
  issuedComposeDrafts.delete(pendingDraft);
  return {
    ok: true,
    status: "confirmed_send_ready",
    sent: false,
    to: issued.to,
    subject: issued.subject,
    body_preview: body,
    paid_fallback: false,
  };
}
