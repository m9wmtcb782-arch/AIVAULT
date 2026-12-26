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
  const normalized = lower(filename).replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\s.]+$/g, "");
  const parts = normalized.split(".").map((part) => part.trim()).filter(Boolean);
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

export const OFFICIAL_TRUSTED_DOMAINS = Object.freeze({
  "esunbank.com.tw": Object.freeze({ label: "玉山銀行", type: "bank" }),
  "ctbcbank.com": Object.freeze({ label: "中國信託", type: "bank" }),
  "cathaybk.com.tw": Object.freeze({ label: "國泰世華", type: "bank" }),
  "taishinbank.com.tw": Object.freeze({ label: "台新銀行", type: "bank" }),
  "fubon.com": Object.freeze({ label: "富邦金控／台北富邦", type: "bank" }),
  "cht.com.tw": Object.freeze({ label: "中華電信", type: "telecom" }),
  "taiwanmobile.com": Object.freeze({ label: "台灣大哥大", type: "telecom" }),
  "fetnet.net": Object.freeze({ label: "遠傳電信", type: "telecom" }),
});

function domainMatches(host, domain) {
  return host === domain || host.endsWith("." + domain);
}

function officialDomainEntry(host) {
  if (!host) return null;
  if (host.endsWith(".gov.tw")) {
    return { label: "台灣政府官方網域（" + host + "）", org: "", type: "gov" };
  }
  for (const [domain, entry] of Object.entries(OFFICIAL_TRUSTED_DOMAINS)) {
    if (domainMatches(host, domain)) return { label: entry.label + "官方信箱", org: entry.label, type: entry.type };
  }
  return null;
}

function looksLikeOfficialDomain(host) {
  if (!host || officialDomainEntry(host)) return false;
  const compact = host.replace(/[^a-z0-9]/g, "");
  if (host.includes("gov.tw") || host.includes("gov-tw") || host.includes("gov_tw")) return true;
  const brands = ["esunbank", "ctbcbank", "cathaybk", "taishinbank", "fubon", "taiwanmobile", "fetnet"];
  if (brands.some((brand) => compact.includes(brand))) return true;
  if (/(^|[.\-_])cht([.\-_]|$)/.test(host)) return true;
  return false;
}

function blockedSenderSet(value) {
  const out = new Set();
  const add = (item) => {
    if (typeof item === "string") {
      const key = normalizeTrustedEmail(item) || exactSenderEmail(item);
      if (key) out.add(key);
    } else if (item && typeof item === "object") {
      add(item.email);
    }
  };
  if (Array.isArray(value) || value instanceof Set) {
    for (const item of value) add(item);
  } else if (value instanceof Map) {
    for (const key of value.keys()) add(key);
  } else if (value && typeof value === "object") {
    for (const key of Object.keys(value)) add(key);
  }
  return out;
}

function userTrustedSet(value) {
  const out = new Set();
  const add = (item) => {
    const key = normalizeTrustedEmail(item);
    if (key) out.add(key);
  };
  if (Array.isArray(value)) {
    for (const item of value) add(typeof item === "string" ? item : item?.email);
  } else if (value instanceof Map) {
    for (const key of value.keys()) add(key);
  } else if (value && typeof value === "object") {
    for (const key of Object.keys(value)) add(key);
  }
  return out;
}

function forcedInterception(base, threatType, risk, reason) {
  const reasons = base.reasons.slice();
  if (!reasons.includes(reason)) reasons.unshift(reason);
  const risk_score = clampScore(Math.max(base.risk_score, risk));
  return {
    ...base,
    category: "scam",
    category_label: CATEGORY_LABELS.scam,
    risk_score,
    reasons,
    recommended_action: "quarantine",
    paid_fallback: false,
    threat_type: threatType,
    intercepted: true,
    hard_intercepted: true,
    official_verified: false,
    official_label: null,
    user_trusted: false,
    darkstar_report: {
      threat_type: threatType,
      threat_label: THREAT_LABELS[threatType],
      risk_score,
      summary: THREAT_LABELS[threatType] + "，風險分 " + risk_score + "/100",
      reasons: reasons.slice(),
      quarantine_status: {
        attachments_blocked: threatType === "virus" || base.darkstar_report.quarantine_status.attachments_blocked,
        links_disabled: true,
        label: "已隔離：未下載附件／未點擊連結",
      },
      paid_fallback: false,
    },
  };
}

const TW_ROUTINE_SERVICES = Object.freeze([
  { label: "蝦皮購物", domains: ["shopee.tw", "shp.ee"], type: "general" },
  { label: "PChome", domains: ["pchome.com.tw", "pchome.tw"], type: "general" },
  { label: "momo購物網", domains: ["momo.com.tw", "momoshop.com.tw"], type: "general" },
  { label: "中華郵政", domains: ["post.gov.tw"], type: "general" },
  { label: "黑貓宅急便", domains: ["t-cat.com.tw"], type: "general" },
]);

function routineService(host) {
  if (!host) return null;
  if (host.endsWith(".edu.tw") && host.length > ".edu.tw".length) {
    return { label: "台灣學校", domains: [host], type: "school" };
  }
  return TW_ROUTINE_SERVICES.find((service) => service.domains.some((domain) => domainMatches(host, domain))) || null;
}

function routineLinkAllowed(host, senderDomain, service) {
  if (!host) return false;
  if (service.type === "school") {
    if (host === senderDomain || host.endsWith("." + senderDomain)) return true;
    // Allow links between subdomains of the same school, e.g. mail.ntu.edu.tw and my.ntu.edu.tw.
    const schoolRoot = (value) => {
      const labels = value.split(".");
      return labels.length >= 3 ? labels.slice(-3).join(".") : value;
    };
    return host.endsWith(".edu.tw") && schoolRoot(host) === schoolRoot(senderDomain);
  }
  return service.domains.some((domain) => domainMatches(host, domain));
}

function passedAuth(email, key) {
  const direct = lower(email?.[key]);
  if (direct) return direct === "pass";
  const blob = lower([
    email?.authenticationResults,
    email?.auth,
    email?.headers?.["authentication-results"],
  ].filter(Boolean).join(" "));
  const match = blob.match(new RegExp("\\b" + key + "\\s*=\\s*([a-z]+)"));
  return Boolean(match && match[1] === "pass");
}

// Combine topic, coercive or financial action, and a delivery channel.
// A single ordinary word such as "包裹" or "帳單" is not enough.
function detectTaiwanScamPattern(email, content) {
  const text = lower(content);
  const has = (re) => re.test(text);
  const links = urlsOf(email).length > 0 || /\bwww\.[a-z0-9-]+\./i.test(text);
  const payment = has(/補繳|补缴|繳費|缴费|繳納|繳款|付款|支付|刷卡|信用卡|匯款|汇款|轉帳|转账|扣款|收費|费用|費用/);

  const parcel = has(/包裹|郵件招領|宅配|宅急便|快遞|快递|物流|配送|投遞|投递|中華郵政|郵局|黑貓/);
  const parcelProblem = has(/地址不全|地址不詳|地址錯誤|地址有誤|地址异常|地址異常|配送失敗|配送失败|投遞失敗|投递失败|無法配送|無法投遞|派送失敗|暫停配送|暫停派送|滯留|滞留|退回海關|欠費|欠费|關稅|关税|清關|清关/);
  const parcelAction = has(/更新.{0,6}(地址|資料)|修改.{0,6}(地址|資料)|補繳|關稅|关税|清關費|重新配送|重配送|刷卡|欠費|欠费/);
  if (parcel && parcelProblem && parcelAction && (links || has(/刷卡|信用卡|轉帳|匯款/))) {
    return { type: "phishing", reason: "疑似包裹異常或補繳關稅詐騙" };
  }

  if (has(/罰單|罚单|交通違規|交通违规|違規通知|交通裁決|裁決所/) &&
      has(/逾期|未繳|未缴|強制執行|强制执行|滯納金/) && links) {
    return { type: "phishing", reason: "疑似交通罰單逾期繳費釣魚" };
  }

  if (has(/分期/) && has(/誤設|误设|錯誤設定|错误设定|設定錯誤|解除|取消|重複扣款|重复扣款/) &&
      has(/atm|網銀|网银|網路銀行|网络银行|自動櫃員機|轉帳|转账|匯款|汇款/)) {
    return { type: "scam", reason: "疑似解除分期付款詐騙" };
  }

  if (has(/電費|电费|水費|水费|瓦斯費|台電|台电|台灣電力|台灣自來水|台北自來水/) &&
      has(/停電|停电|停水|停止供電|停止供水|斷電|断电|逾期|催繳|催缴|欠費|欠费/) &&
      payment && links) {
    return { type: "phishing", reason: "疑似水電費催繳或停供詐騙" };
  }

  const account = has(/帳號|账号|帳戶|账户|apple\s*id|apple\s*account|icloud|google|會員|会员/);
  const suspended = has(/停權|停权|停用|凍結|冻结|鎖定|锁定|異常|异常|可疑活動|可疑活动|受限|限制使用|suspend|locked|disabled/);
  const verify = has(/驗證|验证|確認身分|确认身份|確認身份|登入|登录|信用卡|密碼|密码|verify|login|password/);
  if (account && suspended && verify && links) {
    return { type: "phishing", reason: "疑似帳號停權或異常驗證釣魚" };
  }

  if (has(/保證獲利|保证获利|保證收益|保证收益|穩賺|稳赚|保本保息|高報酬|高报酬|高收益|飆股|飙股|內線消息|内线消息|帶單|带单/) &&
      has(/投資|投资|股票|股市|飆股|飙股|券商|報酬|报酬|獲利|获利|理財|理财|加密貨幣|虛擬貨幣/)) {
    return { type: "scam", reason: "疑似保證獲利或高報酬投資詐騙" };
  }
  return null;
}

export function classifyEmail(email = {}, options = {}) {
  const base = classifyEmailBase(email, options);
  const rawFrom = email?.from || email?.fromAddress || "";
  const fromEmail = exactSenderEmail(rawFrom);
  const trusted = mergedTrustedSenders(options?.trustedSenders);
  const fromDomain = fromEmail ? fromEmail.slice(fromEmail.lastIndexOf("@") + 1) : "";
  const actualDomain = fromDomain || domainOf(rawFrom);
  const userTrusted = Boolean(fromEmail && userTrustedSet(options?.trustedSenders).has(fromEmail));
  const domainEntry = officialDomainEntry(fromDomain);
  const builtin = fromEmail && Object.prototype.hasOwnProperty.call(OFFICIAL_TRUSTED_SENDERS, fromEmail)
    ? { ...trustedEntry(OFFICIAL_TRUSTED_SENDERS[fromEmail]), type: "gov" }
    : null;
  const official = builtin || domainEntry;
  const personal = userTrusted && fromEmail ? trusted.get(fromEmail) : null;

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
  const blacklisted = blacklist.has(actualDomain) || urlHosts.some((host) => blacklist.has(host));
  const shortened = urlHosts.some((host) => SHORTENERS.includes(host));
  const dangerous = attachmentsOf(email).some((name) =>
    extensionsOf(name).some((ext) => DANGEROUS_EXT.includes(ext) || EXEC_EXT.has(ext) || MACRO_EXT.has(ext))
  );
  const authFailed = authResult(email).length > 0 || hasRecordedAuthFailure(email);
  const hardFailure = authFailed || replyMismatch || senderConflict || dangerous || base.threat_type === "virus" || blacklisted || shortened;

  const blocked = blockedSenderSet(options?.blockedSenders);
  const extracted = extractEmailAddress(rawFrom);
  if ((fromEmail && blocked.has(fromEmail)) || (extracted && blocked.has(extracted))) {
    const result = forcedInterception(base, "scam", 85, "使用者手動標記為詐騙寄件者");
    result.user_blocked = true;
    return result;
  }

  if ((official || personal) && !hardFailure) {
    const isOfficial = Boolean(official);
    const label = isOfficial ? official.label : personal.label;
    const reasons = [];
    if (isOfficial) reasons.push("官方認證寄件者：" + label + "（通過寄件驗證且無危險附件）");
    if (userTrusted) reasons.push("使用者個人信任寄件者");
    const category = isOfficial && official.type === "bank" ? "bank" : "general";
    // Preserve the existing label behavior for custom trusted senders.
    return {
      ...base,
      category,
      category_label: CATEGORY_LABELS[category],
      risk_score: 0,
      reasons,
      recommended_action: "keep",
      paid_fallback: false,
      threat_type: "none",
      intercepted: false,
      hard_intercepted: false,
      official_verified: isOfficial,
      official_label: isOfficial ? label : null,
      user_trusted: userTrusted,
      darkstar_report: {
        threat_type: "none",
        threat_label: isOfficial ? "官方認證寄件者" : "使用者個人信任寄件者",
        risk_score: 0,
        summary: reasons.join("；"),
        reasons: reasons.slice(),
        quarantine_status: {
          attachments_blocked: false,
          links_disabled: false,
          label: isOfficial ? "官方認證信件：未隔離" : "個人信任信件：未隔離",
        },
        paid_fallback: false,
      },
    };
  }

  const impersonation = !official && (impersonatesOfficialSender(rawFrom, fromEmail, trusted) || looksLikeOfficialDomain(actualDomain));
  // Authenticated schools and Taiwan commerce services may send routine login links.
  // This is narrower than official verification and never overrides security failures.
  const service = routineService(fromDomain);
  if (!official && !personal && service && !hardFailure && !impersonation &&
      passedAuth(email, "spf") && passedAuth(email, "dkim") &&
      base.threat_type !== "virus" &&
      urlHosts.every((host) => routineLinkAllowed(host, fromDomain, service))) {
    const content = [email?.subject, email?.body, email?.html].map(textOf).join("\n");
    const sensitiveRequest = /(?:輸入|提供|回覆|傳送|寄送).{0,12}(?:密碼|驗證碼|信用卡|卡號)|(?:密碼|驗證碼).{0,6}(?:回覆|提供)/.test(content);
    const routineLoginOnly = base.threat_type === "none" ||
      (base.threat_type === "phishing" && base.risk_score === 0 && base.reasons.length === 0);
    if (!sensitiveRequest && routineLoginOnly && !detectTaiwanScamPattern(email, content)) {
      const category = service.type === "school" ? "school" : "general";
      const reasons = ["已通過寄件驗證的台灣服務通知：" + service.label];
      return {
        ...base,
        category,
        category_label: CATEGORY_LABELS[category],
        risk_score: 0,
        reasons,
        recommended_action: "keep",
        paid_fallback: false,
        threat_type: "none",
        intercepted: false,
        hard_intercepted: false,
        official_verified: false,
        official_label: null,
        user_trusted: false,
        darkstar_report: {
          threat_type: "none",
          threat_label: THREAT_LABELS.none,
          risk_score: 0,
          summary: "未攔截",
          reasons: reasons.slice(),
          quarantine_status: {
            attachments_blocked: false,
            links_disabled: false,
            label: "未隔離",
          },
          paid_fallback: false,
        },
      };
    }
  }

  if (official || personal || impersonation) {
    const reason = official
      ? "官方寄件者未通過完整性檢查，不予認證"
      : personal
        ? "個人信任寄件者未通過完整性檢查，不予信任"
        : "疑似冒用官方寄件者或仿冒官方網域";
    let threatType = base.threat_type;
    if (dangerous || threatType === "virus") threatType = "virus";
    else if (threatType === "none") threatType = "phishing";
    return forcedInterception(base, threatType, 70, reason);
  }

  return {
    ...base,
    official_verified: false,
    official_label: null,
    user_trusted: false,
    hard_intercepted: Boolean(hardFailure && base.intercepted),
  };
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

  const taiwanPattern = detectTaiwanScamPattern(email, content);
  if (taiwanPattern) {
    score = Math.max(score, 65);
    reasons.push(taiwanPattern.reason);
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
  const taiwanPattern = detectTaiwanScamPattern(email, ctx.content);
  if (virus) threat_type = "virus";
  else if (taiwanPattern) threat_type = taiwanPattern.type;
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
    const fresh = evaluateDarkstarReplyPolicy(email, classifyEmail(email, {
      trustedSenders: options?.trustedSenders,
      blockedSenders: options?.blockedSenders,
    }), settings);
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
