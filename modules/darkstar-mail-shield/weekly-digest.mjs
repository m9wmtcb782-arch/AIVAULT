// Privacy-preserving weekly digest for Dark Star mail shield.
// Pure ES module for browsers and Node.js.

const REDACTED = "[已遮蔽]";

export function formatTaipeiDateTime(input) {
  if (input == null || input === "") return "時間未提供";
  let date;
  if (input instanceof Date) date = new Date(input.getTime());
  else if (typeof input === "number") date = new Date(input);
  else if (typeof input === "string" && input.trim()) {
    const value = input.trim();
    // A bare clock time or relative label does not identify a full date.
    if (!/\d{4}/.test(value)) return "時間未提供";
    date = new Date(value);
  } else return "時間未提供";
  if (Number.isNaN(date.getTime())) return "時間未提供";

  const parts = {};
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (const part of formatter.formatToParts(date)) parts[part.type] = part.value;
  return parts.year.padStart(4, "0") + "/" + parts.month + "/" + parts.day + " " + parts.hour + ":" + parts.minute;
}

function maskEmail(address) {
  const normalized = address.replace(/＠|%40/gi, "@");
  const at = normalized.lastIndexOf("@");
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  const lowerDomain = domain.toLowerCase();
  if (lowerDomain.endsWith(".gov.tw") && lowerDomain.length > ".gov.tw".length) return normalized;
  if (/^[^*]?\*{3}$/u.test(local)) return normalized;
  const first = Array.from(local)[0] || "";
  return first + "***@" + domain;
}

export function sanitizeDigestLine(text) {
  if (text == null) return "";
  let value = typeof text === "string" ? text : (typeof text === "number" || typeof text === "boolean" ? String(text) : "");
  value = value
    .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, REDACTED)
    .replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, REDACTED)
    .replace(/\bgsk_[A-Za-z0-9_-]+/gi, REDACTED)
    .replace(/AIza[A-Za-z0-9_-]+/g, REDACTED)
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/gi, REDACTED)
    .replace(/\bsk-[A-Za-z0-9_-]+/gi, REDACTED)
    .replace(/\beyJ[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){0,2}/g, REDACTED)
    .replace(/((?:app[_ -]?password|password|passwd|pwd|api[_ -]?key|access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|secret|token|authorization|private[_ -]?key|密碼|權杖)["']?\s*[:=：]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&，；]+)/gi, (_all, prefix) => prefix + REDACTED)
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, (_all, scheme) => scheme + REDACTED + "@");

  // Restrict local parts to address characters, while still masking international addresses.
  value = value.replace(/[A-Za-z0-9\u00a1-\uffff._%+*'’-]+(?:@|＠|%40)[A-Za-z0-9\u00a1-\uffff-]+(?:\.[A-Za-z0-9\u00a1-\uffff-]+)+/gu, (match) => {
    // Chinese prose often touches an address; keep preceding CJK text separate when possible.
    const split = /^([\u3000-\u303f\u3400-\u9fff\uff00-\uffef]*?)([A-Za-z0-9._%+*'’-]+(?:@|＠|%40).+)$/u.exec(match);
    if (split && split[1]) return split[1] + maskEmail(split[2]);
    return maskEmail(match);
  });
  value = value.replace(/\s+/g, " ").trim();
  return Array.from(value).slice(0, 300).join("");
}

function count(value) {
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function extract(item) {
  if (!item || typeof item !== "object") return null;
  const c = item.classification || item.imported_classification || item.raw?.imported_classification || item;
  const raw = item.raw || item;
  const date = raw.received_at ?? raw.date ?? item.received_at ?? item.date ?? null;
  return {
    c,
    subject: item.subject ?? raw.subject ?? item.subject_preview ?? raw.subject_preview ?? "",
    date,
    sender: raw.sender_masked || raw.from || item.sender_masked || item.from || "",
  };
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function buildDarkstarWeeklyDigest(input, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  let list = [];
  let report = null;
  if (Array.isArray(input)) list = input;
  else if (input && typeof input === "object") {
    report = input;
    if (Array.isArray(input.items)) list = input.items;
    else if (Array.isArray(input.emails)) list = input.emails;
  }

  const entries = list.filter((item) => !(item && item.trashed === true)).map(extract).filter(Boolean);
  const threat_counts = { scam: 0, phishing: 0, virus: 0 };
  let intercepted_total = 0;
  let official_verified_count = 0;
  let user_trusted_count = 0;
  const reasons = new Map();

  for (const { c } of entries) {
    const intercepted = c.intercepted === true || c.category === "scam";
    if (intercepted) intercepted_total += 1;
    if (Object.prototype.hasOwnProperty.call(threat_counts, c.threat_type)) threat_counts[c.threat_type] += 1;
    if (c.official_verified === true) official_verified_count += 1;
    if (c.user_trusted === true) user_trusted_count += 1;
    if (intercepted) {
      const unique = new Set((Array.isArray(c.reasons) ? c.reasons : []).map(sanitizeDigestLine).filter(Boolean));
      for (const reason of unique) reasons.set(reason, (reasons.get(reason) || 0) + 1);
    }
  }

  const top_reasons = [...reasons]
    .map(([reason, n]) => ({ reason, count: n }))
    .sort((a, b) => b.count - a.count || compareText(a.reason, b.reason))
    .slice(0, 3);

  const safety_recommendations = [];
  if (threat_counts.virus > 0) safety_recommendations.push("請勿開啟或下載可疑附件，尤其是副檔名為 .exe、.zip 或含巨集的檔案。");
  if (threat_counts.phishing > 0) safety_recommendations.push("請勿點擊可疑連結，也不要在陌生網站輸入帳號、密碼或驗證碼；請自行前往官方網站確認。");
  if (threat_counts.scam > 0) safety_recommendations.push("遇到要求匯款、解除分期或提供金融資料的信件，請先撥打 165 反詐騙專線查證。");
  if (intercepted_total > 0 && safety_recommendations.length === 0) {
    safety_recommendations.push("請勿回覆遭攔截的信件，並透過官方管道確認寄件者身分。");
  }
  if (intercepted_total === 0) {
    safety_recommendations.push(entries.length
      ? "目前未發現高風險信件。開啟連結或附件前，仍請確認寄件者身分。"
      : "目前沒有可彙整的信件。收到新信件時，仍請確認寄件者身分後再開啟連結或附件。");
  }

  const scanValue = opts.last_scan_at ?? opts.lastScanAt ?? opts.generated_at ?? report?.generated_at ?? null;
  const last_scan_at = formatTaipeiDateTime(scanValue);
  const anchor = last_scan_at !== "時間未提供" ? new Date(scanValue) : new Date(opts.now ?? Date.now());
  const end = Number.isNaN(anchor.getTime()) ? new Date() : anchor;
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  const period_label = opts.period_label
    ? sanitizeDigestLine(opts.period_label)
    : formatTaipeiDateTime(start) + " ～ " + formatTaipeiDateTime(end) + "（台北時間）";

  let source = opts.source_label ?? opts.sourceLabel ?? opts.source;
  if (source === "real_scan_report" || source === "real") source = "真實暗星掃描回報";
  else if (source === "demo") source = "演練範例";
  if (!source) {
    const real = Boolean(report) || list.some((item) => item?.source === "real_scan_report" || item?.raw?.source === "real_scan_report");
    source = real ? "真實暗星掃描回報" : "演練範例";
  }

  const recent_emails = entries
    .map((entry, index) => {
      const parsed = formatTaipeiDateTime(entry.date);
      return {
        subject: sanitizeDigestLine(entry.subject) || "（無主旨）",
        sender: sanitizeDigestLine(entry.sender),
        time: parsed,
        intercepted: entry.c.intercepted === true || entry.c.category === "scam",
        sort: parsed === "時間未提供" ? -Infinity : new Date(entry.date).getTime(),
        index,
      };
    })
    .sort((a, b) => (a.sort === b.sort ? a.index - b.index : b.sort > a.sort ? 1 : -1))
    .slice(0, 5)
    .map(({ sort, index, ...rest }) => rest);

  const digest = {
    schema_version: "1.0",
    paid_fallback: false,
    period_label,
    last_scan_at,
    source_label: sanitizeDigestLine(source),
    total_scanned: entries.length,
    intercepted_total,
    threat_counts,
    official_verified_count,
    user_trusted_count,
    top_reasons,
    safety_recommendations,
    recent_emails,
    text: "",
  };
  digest.text = formatDarkstarWeeklyDigestText(digest);
  return digest;
}

export function formatDarkstarWeeklyDigestText(digest = {}) {
  const d = digest || {};
  const t = d.threat_counts || {};
  const lines = [
    "🛡️ 暗星防詐週報",
    "資料來源：" + (sanitizeDigestLine(d.source_label) || "演練範例"),
    "統計期間：" + (sanitizeDigestLine(d.period_label) || "時間未提供"),
    "最後掃描：" + (sanitizeDigestLine(d.last_scan_at) || "時間未提供") +
      (d.last_scan_at && d.last_scan_at !== "時間未提供" ? "（台北時間）" : ""),
    "",
    "📊 檢測摘要",
    "掃描信件：" + count(d.total_scanned) + " 封",
    "攔截信件：" + count(d.intercepted_total) + " 封",
    "🚨 詐騙：" + count(t.scam) + " 封",
    "🎣 釣魚：" + count(t.phishing) + " 封",
    "☣️ 病毒：" + count(t.virus) + " 封",
    "✅ 官方認證：" + count(d.official_verified_count) + " 封",
    "🤝 個人信任：" + count(d.user_trusted_count) + " 封",
    "",
    "🔎 前三大高風險原因",
  ];
  const reasons = Array.isArray(d.top_reasons) ? d.top_reasons.slice(0, 3) : [];
  if (reasons.length) {
    reasons.forEach((item, index) => {
      lines.push((index + 1) + ". " + sanitizeDigestLine(item?.reason) + "（" + count(item?.count) + " 次）");
    });
  } else {
    lines.push("無高風險原因。");
  }

  const recent = Array.isArray(d.recent_emails) ? d.recent_emails.slice(0, 5) : [];
  if (recent.length) {
    lines.push("", "✉️ 近期信件");
    for (const item of recent) {
      lines.push(
        "- " + (sanitizeDigestLine(item?.time) || "時間未提供") +
        "｜" + (item?.intercepted ? "已攔截" : "未攔截") +
        "｜" + (sanitizeDigestLine(item?.subject) || "（無主旨）") +
        (item?.sender ? "｜" + sanitizeDigestLine(item.sender) : ""),
      );
    }
  }

  lines.push("", "💡 安全建議");
  for (const tip of Array.isArray(d.safety_recommendations) ? d.safety_recommendations : []) {
    const safe = sanitizeDigestLine(tip);
    if (safe) lines.push("- " + safe);
  }
  lines.push("", "費用 $0 · 不切換付費 API");
  return lines.join("\n");
}
