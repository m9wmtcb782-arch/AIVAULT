// Filtered, privacy-preserving CSV export of intercepted mail.
import { formatTaipeiDateTime, sanitizeDigestLine } from "./weekly-digest.mjs";

const THREAT_LABELS = { scam: "詐騙", phishing: "釣魚", virus: "病毒" };

export const INTERCEPT_CSV_HEADERS = Object.freeze([
  "收件時間 (台北)", "威脅類型", "風險分數", "寄件網域／脫敏寄件者", "主旨摘要", "可疑網址網域", "暗星攔截理由",
]);

function parts(email) {
  const c = email?.classification || email?.imported_classification || email?.raw?.imported_classification || email || {};
  const raw = email?.raw || email || {};
  return { c, raw };
}

function threatOf(c) {
  if (c.threat_type === "scam" || c.threat_type === "phishing" || c.threat_type === "virus") return c.threat_type;
  if (c.category === "phishing" || c.category === "virus") return c.category;
  if (c.category === "scam") return "scam";
  return "none";
}

function dateOf(email) {
  const { raw } = parts(email);
  for (const value of [raw.received_at, raw.date, email?.received_at, email?.date]) {
    const formatted = formatTaipeiDateTime(value);
    if (formatted !== "時間未提供") return formatted;
  }
  return "時間未提供";
}

function validDay(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function filterInterceptedEmails(emails, options = {}) {
  if (!Array.isArray(emails)) return [];
  const opts = options || {};
  const type = opts.threatType || "all";
  if (!["all", "scam", "phishing", "virus"].includes(type)) return [];
  const fromDate = opts.fromDate || "";
  const toDate = opts.toDate || "";
  if ((fromDate && !validDay(fromDate)) || (toDate && !validDay(toDate))) return [];

  return emails.filter((email) => {
    if (!email || typeof email !== "object" || email.trashed === true) return false;
    const { c } = parts(email);
    const threat = threatOf(c);
    const trusted = c.user_trusted === true || email.user_trusted === true;
    if (trusted && c.hard_intercepted !== true) return false;
    const intercepted = c.intercepted === true || (c.intercepted !== false && threat !== "none");
    if (!intercepted) return false;
    if (type !== "all" && threat !== type) return false;
    if (fromDate || toDate) {
      const formatted = dateOf(email);
      if (formatted === "時間未提供") return false;
      const day = formatted.slice(0, 10).replace(/\//g, "-");
      if (fromDate && day < fromDate) return false;
      if (toDate && day > toDate) return false;
    }
    return true;
  });
}

function collectText(value, out, depth = 0) {
  if (value == null || depth > 3) return;
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectText(item, out, depth + 1);
  } else if (typeof value === "object") {
    for (const key of ["url", "href", "link"]) {
      if (typeof value[key] === "string") out.push(value[key]);
    }
  }
}

function hostnameOf(value) {
  try {
    let normalized = value.replace(/[.,;:!?)\]}]+$/g, "").replace(/^hxxp/i, "http");
    if (normalized.startsWith("//")) normalized = "http:" + normalized;
    else if (!/^https?:\/\//i.test(normalized)) normalized = "http://" + normalized;
    const host = new URL(normalized).hostname.toLowerCase().replace(/\.$/, "");
    return host;
  } catch {
    return "";
  }
}

export function extractSuspiciousUrlDomains(email) {
  if (!email || typeof email !== "object") return [];
  const { c, raw } = parts(email);
  const domains = new Set();
  const add = (value) => {
    const host = hostnameOf(value);
    if (host) domains.add(host);
  };
  const sources = [...new Set([email, raw, c, c.darkstar_report].filter((x) => x && typeof x === "object"))];
  for (const source of sources) {
    for (const key of ["urls", "links", "body", "snippet", "reasons"]) {
      const texts = [];
      collectText(source[key], texts);
      for (const text of texts) {
        const decoded = text.replace(/&amp;/gi, "&");
        const pattern = /(?:\b(?:https?|hxxps?):\/\/|\bwww\.)[^\s<>"'\x60\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi;
        let found = false;
        for (const match of decoded.matchAll(pattern)) {
          found = true;
          add(match[0]);
        }
        if (!found && (key === "urls" || key === "links")) {
          const bare = decoded.trim();
          if (/^(?:\/\/)?(?:[a-z0-9-]+\.)+[a-z0-9-]+(?::\d+)?(?:[/?#][^\s]*)?$/i.test(bare)) add(bare);
        }
      }
    }
  }
  return [...domains];
}

function scrub(value) {
  if (value == null) return "";
  const text = String(value).replace(
    /(?:\b(?:https?|hxxps?):\/\/|\bwww\.)[^\s<>"'\x60\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]+/gi,
    (match) => {
      const trailing = (match.match(/[.,;:!?)\]}]+$/) || [""])[0];
      return (hostnameOf(match) || "[已遮蔽網址]") + trailing;
    },
  );
  return sanitizeDigestLine(text);
}

export function sanitizeCsvCell(value) {
  if (value == null) return "";
  const original = String(value);
  let text = scrub(original);
  const dangerous =
    /^[\s\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]*[=+\-@]/u.test(original) ||
    /^[\t\r\n]/u.test(original) ||
    /^[=+\-@]/u.test(text);
  if (dangerous) text = "'" + text;
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function senderOf(email) {
  const { raw } = parts(email);
  const candidates = [raw.sender_masked, email.sender_masked, raw.from, email.from, raw.from_email, email.from_email];
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    const angle = candidate.match(/<([^<>]+)>/);
    const text = (angle ? angle[1] : candidate).trim();
    const match = text.match(/[^\s<>"'\x60,;]+(?:@|＠|%40)[^\s<>"'\x60,;]+/iu);
    if (match) {
      const address = sanitizeDigestLine(match[0]);
      const at = address.lastIndexOf("@");
      if (at < 0) return "[已遮蔽]";
      const local = address.slice(0, at);
      const domain = address.slice(at + 1);
      // Never export a complete mailbox address in the sender column.
      const masked = /^[^*]?\*{3}$/u.test(local) ? local : (Array.from(local)[0] || "") + "***";
      return masked + "@" + domain;
    }
  }
  const domain = raw.from_domain || email.from_domain || "";
  return typeof domain === "string" && domain ? scrub(domain) : "未知寄件者";
}

export function buildInterceptedCsv(emails, options = {}) {
  const rows = [INTERCEPT_CSV_HEADERS.map(sanitizeCsvCell).join(",")];
  for (const email of filterInterceptedEmails(emails, options)) {
    const { c, raw } = parts(email);
    const threat = threatOf(c);
    const risk = Number(c.risk_score);
    const domains = extractSuspiciousUrlDomains(email);
    const reasons = Array.isArray(c.reasons) && c.reasons.length
      ? c.reasons
      : Array.isArray(c.darkstar_report?.reasons) ? c.darkstar_report.reasons : [];
    const subject = email.subject ?? raw.subject ?? email.subject_preview ?? raw.subject_preview ?? "";
    const cells = [
      dateOf(email),
      THREAT_LABELS[threat] || "詐騙",
      Number.isFinite(risk) ? Math.max(0, Math.min(100, risk)) : 0,
      senderOf(email),
      subject,
      domains.length ? domains.join("; ") : "無",
      reasons.filter((reason) => typeof reason === "string").map(scrub).join("；"),
    ];
    rows.push(cells.map(sanitizeCsvCell).join(","));
  }
  return "\uFEFF" + rows.join("\r\n") + "\r\n";
}
