import {
  normalizeAppPassword,
  validateAppPassword,
  classifyEmail,
  createTwoStepDeleteGuard,
  buildAnonymizedScamSignal,
  summarizeWithFreeAi,
  extractEmailAddress,
  getDefaultAccountBinding,
  getDefaultMailAutomationSettings,
  normalizeMailAutomationSettings,
  evaluateDarkstarReplyPolicy,
  createDarkstarReplyDraft,
  confirmDarkstarReply,
  createComposePreviewDraft,
  confirmComposeSend,
} from "./classifier-engine.mjs";
import { analyzeEmailSemantics, mergeRuleAndSemanticVerdict } from "./semantic-analyzer.mjs";
import { buildDarkstarWeeklyDigest, formatTaipeiDateTime } from "./weekly-digest.mjs";
import { buildInterceptedCsv, filterInterceptedEmails } from "./intercept-export.mjs";
import {
  MAX_REPORT_BYTES,
  validateAndParseShieldReport,
  applyUserFeedbackToImportedEmail,
  loadImportedReport,
  saveImportedReport,
  clearImportedReport,
  formatShieldReportTime,
  exportFeedbackBackup,
  validateAndParseFeedbackBackup,
  formatFeedbackSenderLabel,
} from "./report-loader.mjs";

const PROVIDERS = {
  gmail: { host: "imap.gmail.com", port: 993 },
  outlook: { host: "outlook.office365.com", port: 993 },
  hotmail: { host: "outlook.office365.com", port: 993 },
  custom: { host: "", port: 993 },
};

const FOLDERS = [
  ["all", "📥 全部收件匣"],
  ["scam", "🚨 疑似詐騙"],
  ["bank", "🏦 銀行通知"],
  ["school", "🎓 學校通知"],
  ["ads", "📢 廣告促銷"],
  ["general", "✉️ 一般重要"],
  ["trash", "🗑️ 垃圾桶"],
  ["intercept", "🛡️ 暗星攔截回報"],
  ["threat-scam", "🚨 詐騙"],
  ["threat-phishing", "🎣 釣魚"],
  ["threat-virus", "☣️ 病毒"],
];

const PILLS = [
  ["all", "全部"],
  ["scam", "詐騙"],
  ["bank", "銀行"],
  ["school", "學校"],
  ["ads", "廣告"],
  ["general", "一般"],
  ["trash", "垃圾桶"],
  ["intercept", "🛡️ 暗星攔截回報"],
  ["threat-scam", "🚨 詐騙"],
  ["threat-phishing", "🎣 釣魚"],
  ["threat-virus", "☣️ 病毒"],
];

const BADGE = {
  scam: "🚨 詐騙",
  bank: "🏦 銀行",
  school: "🎓 學校",
  ads: "📢 廣告",
  general: "✉️ 一般",
};

const DEMO_MAILS = [
  {
    id: "demo-official-einvoice",
    from: "財政部電子發票整合服務平台 <einvoice@einvoice.nat.gov.tw>",
    subject: "電子發票通知：載具驗證",
    body: "您有一張新的電子發票。如需確認載具，請點擊驗證並完成載具驗證。",
    spf: "pass",
    dkim: "pass",
    dmarc: "pass",
    received_at: "2026-12-26T17:10:00+08:00",
    time: "17:10",
    messageId: "<demo-official-einvoice@example>",
  },
  {
    id: "demo-virus",
    from: "電子發票 <invoice@billing-notice.example>",
    subject: "電子發票開立通知",
    body: "請下載附件並開啟執行。",
    attachments: ["電子發票_202612.pdf.exe"],
    received_at: "2026-12-26T17:05:00+08:00",
    time: "17:05",
    messageId: "<demo-virus@example>",
  },
  {
    id: "demo-phish",
    from: "帳號安全 <security@login-check.example>",
    subject: "帳號安全驗證",
    body: "請立即登入並輸入驗證碼 https://bit.ly/fake-login",
    spf: "fail",
    dkim: "fail",
    received_at: "2026-12-26T16:42:00+08:00",
    time: "16:42",
    messageId: "<demo-phish@example>",
  },
  {
    id: "demo-scam",
    from: "分期中心 <notice@installment.example>",
    subject: "解除分期通知",
    body: "請至 ATM 操作安全帳戶，並立即匯款解除分期。",
    received_at: "2026-12-26T16:10:00+08:00",
    time: "16:10",
    messageId: "<demo-scam@example>",
  },
  {
    id: "demo-bank",
    from: "玉山銀行 <notice@esunbank.com.tw>",
    subject: "銀行通知：本月對帳單已產生",
    body: "您的信用卡帳單已可於網路銀行查看。",
    spf: "pass",
    dkim: "pass",
    dmarc: "pass",
    received_at: "2026-12-26T15:20:00+08:00",
    time: "15:20",
    messageId: "<demo-bank@example>",
  },
  {
    id: "demo-school",
    from: "教務處 <office@school.example>",
    subject: "學校通知：期末成績與家長座談",
    body: "請家長查看本學期成績，並留意課程說明。",
    received_at: "2026-12-25T14:20:00+08:00",
    time: "昨天",
    messageId: "<demo-school@example>",
  },
  {
    id: "demo-ads",
    from: "商店 <promo@shop.example>",
    subject: "限時優惠 newsletter",
    body: "本週折扣 30% off。若不想再收到，請取消訂閱 unsubscribe。",
    received_at: "2026-12-25T10:30:00+08:00",
    time: "昨天",
    messageId: "<demo-ads@example>",
  },
  {
    id: "demo-general",
    from: "王小明 <ming@example.com>",
    subject: "明天會議資料",
    body: "附件是明天會議的討論重點，請先看過。",
    received_at: "2026-12-21T09:15:00+08:00",
    time: "週一",
    messageId: "<demo-general@example>",
  },
];

const memoryEnvelopes = new Map();
let cryptoKey = null;
let currentUser = "n_950143@hotmail.com";
let userReports = [];
let pendingReportIds = [];
let pickedThreat = "scam";
let mails = [];
let filter = "all";
let interceptThreat = "all";
const INTERCEPT_THREAT_FILTERS = [["all", "全部"], ["scam", "詐騙"], ["phishing", "釣魚"], ["virus", "病毒"]];
let query = "";
let pendingToken = "";
let readingId = "";
const guard = createTwoStepDeleteGuard();
const selected = new Set();

function $(id) { return document.getElementById(id); }

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function storageKey(userId) { return "mail-shield-preview:" + userId; }

function readSessionUser() {
  try {
    const raw = localStorage.getItem("sb-clcddygkaaqqtsbswgdf-auth-token");
    if (!raw) return "";
    const parsed = JSON.parse(raw);
    const user = parsed?.user || parsed?.currentSession?.user;
    return typeof user?.id === "string" ? user.id : "";
  } catch {
    return "";
  }
}

function updateAccountIndicator() {
  const sessionId = readSessionUser();
  $("accountIndicator").textContent = sessionId
    ? "目前登入帳號：" + sessionId + "；本機預覽命名空間：" + currentUser
    : "尚未讀到登入工作階段；目前本機預覽使用者：" + currentUser;
  $("userAvatar").textContent = (currentUser.slice(-1) || "A").toUpperCase();
}

function loadUserState() {
  try {
    const raw = localStorage.getItem(storageKey(currentUser));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveUserState(state) {
  localStorage.setItem(storageKey(currentUser), JSON.stringify(state));
}

function refreshPasswordBadge() {
  const input = $("appPassword");
  const normalized = normalizeAppPassword(input.value);
  if (input.value !== normalized) input.value = normalized;
  const result = validateAppPassword(normalized);
  $("passwordBadge").textContent = result.valid ? "有效 16 碼" : "尚差 " + Math.max(0, 16 - result.normalizedLength) + " 碼";
}

function bytesToB64(bytes) {
  let text = "";
  for (const b of new Uint8Array(bytes)) text += String.fromCharCode(b);
  return btoa(text);
}

async function encryptPassword(plain) {
  if (!crypto.subtle) throw new Error("WEB_CRYPTO_UNAVAILABLE");
  if (!cryptoKey) cryptoKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const packed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, new TextEncoder().encode(plain)));
  return {
    ciphertext: bytesToB64(packed.slice(0, packed.length - 16)),
    iv: bytesToB64(iv),
    auth_tag: bytesToB64(packed.slice(packed.length - 16)),
  };
}

function toast(text) {
  const node = $("toast");
  node.textContent = text;
  node.classList.remove("error");
  node.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { node.hidden = true; }, 2800);
}

function senderName(raw) {
  const from = String(raw.from || "");
  const name = from.replace(/<[^>]+>/, "").replace(/"/g, "").trim();
  return name || extractEmailAddress(from) || "未知寄件者";
}

function senderAddress(raw) {
  return extractEmailAddress(raw.from || "") || "";
}

function inFolder(item, folder) {
  if (folder === "trash") return item.trashed;
  if (item.trashed) return false;
  if (folder === "all") return true;
  if (folder === "intercept") return item.classification.intercepted === true;
  if (folder === "threat-scam") return item.classification.threat_type === "scam";
  if (folder === "threat-phishing") return item.classification.threat_type === "phishing";
  if (folder === "threat-virus") return item.classification.threat_type === "virus";
  return item.classification.category === folder;
}

function matchesQuery(item) {
  if (!query) return true;
  const hay = [
    senderName(item.raw),
    senderAddress(item.raw),
    item.subject,
    item.raw.body,
    item.classification.category_label,
    ...(item.classification.reasons || []),
  ].join("\n").toLowerCase();
  return hay.includes(query);
}

function currentInterceptThreat() {
  if (filter.startsWith("threat-")) return filter.slice("threat-".length);
  return interceptThreat;
}

function visibleMails() {
  const rows = mails.filter((item) => inFolder(item, filter) && matchesQuery(item));
  if (filter === "intercept") return filterInterceptedEmails(rows, { threatType: interceptThreat });
  return rows;
}

function counts() {
  const out = { all: 0, scam: 0, bank: 0, school: 0, ads: 0, general: 0, trash: 0, intercept: 0, "threat-scam": 0, "threat-phishing": 0, "threat-virus": 0 };
  for (const item of mails) {
    if (item.trashed) out.trash += 1;
    else {
      out.all += 1;
      out[item.classification.category] += 1;
    }
  }
  for (const item of mails) {
    if (item.trashed) continue;
    if (item.classification.intercepted) out.intercept += 1;
    if (item.classification.threat_type === "scam") out["threat-scam"] += 1;
    if (item.classification.threat_type === "phishing") out["threat-phishing"] += 1;
    if (item.classification.threat_type === "virus") out["threat-virus"] += 1;
  }
  out.intercept += userReports.length;
  return out;
}

function setFolder(next) {
  filter = next;
  interceptThreat = "all";
  selected.clear();
  closeDrawer();
  renderAll();
}

function renderFilters() {
  const box = $("filterPills");
  box.replaceChildren();
  const c = counts();
  for (const [key, label] of PILLS) {
    const btn = el("button", label + " " + c[key], { type: "button", class: "pill", "aria-pressed": filter === key ? "true" : "false" });
    btn.addEventListener("click", () => setFolder(key));
    box.appendChild(btn);
  }
}

function renderDrawer() {
  const box = $("drawerFolders");
  box.replaceChildren();
  const c = counts();
  for (const [key, label] of FOLDERS) {
    const btn = el("button", null, { type: "button", class: "drawer-item" });
    btn.appendChild(el("span", label));
    btn.appendChild(el("span", String(c[key])));
    btn.addEventListener("click", () => setFolder(key));
    box.appendChild(btn);
  }
}

function renderBatch() {
  const on = selected.size > 0;
  $("batchToolbar").classList.toggle("on", on);
  $("searchPill").classList.toggle("off", on);
  $("selectedCount").textContent = "已選 " + selected.size + " 封";
}

function threatLabel(type) {
  if (type === "virus") return "☣️ 病毒";
  if (type === "phishing") return "🎣 釣魚";
  if (type === "scam") return "🚨 詐騙";
  return "未攔截";
}


function mailTime(raw) {
  if (!raw) return "時間未提供";
  for (const value of [raw.received_at, raw.date]) {
    const formatted = formatTaipeiDateTime(value);
    if (formatted !== "時間未提供") return formatted;
  }
  return "時間未提供";
}

function currentWeeklyDigest() {
  const imported = importedReportActive;
  return buildDarkstarWeeklyDigest(mails.filter((item) => !item.trashed), {
    source: imported ? "real_scan_report" : "demo",
    last_scan_at: imported ? activeImportedReport?.generated_at : null,
  });
}

function copyDigestFallback(text) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.setAttribute("aria-hidden", "true");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "-9999px";
  area.style.fontSize = "16px";
  document.body.appendChild(area);
  try {
    area.focus();
    area.select();
    area.setSelectionRange(0, 99999);
    return document.execCommand("copy") === true;
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

async function copyWeeklyDigest() {
  const text = currentWeeklyDigest().text;
  let copied = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }
  if (!copied) copied = copyDigestFallback(text);
  toast(copied ? "已複製暗星防詐週報摘要" : "無法複製週報，請改用下載週報。");
}

function downloadWeeklyDigest() {
  let url = "";
  try {
    const text = currentWeeklyDigest().text;
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    url = URL.createObjectURL(blob);
    const link = el("a", null, { href: url, download: "darkstar-mail-shield-weekly-digest.txt" });
    document.body.appendChild(link);
    link.click();
    link.remove();
    toast("已下載暗星防詐週報。");
  } catch {
    toast("無法下載週報，請再試一次。");
  } finally {
    if (url) {
      const created = url;
      setTimeout(() => URL.revokeObjectURL(created), 1000);
    }
  }
}

function weeklyDigestControls() {
  const box = el("div", null, { class: "weekly-digest-controls" });
  const copy = el("button", "📋 複製暗星防詐週報", { type: "button", class: "ms-btn", id: "copyWeeklyDigest" });
  const download = el("button", "⬇️ 下載週報（.txt）", { type: "button", class: "ms-btn", id: "downloadWeeklyDigest" });
  copy.addEventListener("click", copyWeeklyDigest);
  download.addEventListener("click", downloadWeeklyDigest);
  box.appendChild(copy);
  box.appendChild(download);
  return box;
}


function exportInterceptedCsv() {
  let url = "";
  let link = null;
  try {
    const rows = filterInterceptedEmails(visibleMails());
    if (!rows.length) {
      toast("目前沒有可匯出的攔截信件。");
      return;
    }
    const csv = buildInterceptedCsv(rows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    url = URL.createObjectURL(blob);
    const stamp = formatTaipeiDateTime(new Date()).slice(0, 10).replace(/\//g, "");
    link = el("a", null, {
      href: url,
      download: "darkstar-intercepted-" + stamp + ".csv",
      rel: "noopener",
    });
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    const label = (INTERCEPT_THREAT_FILTERS.find(([key]) => key === currentInterceptThreat()) || INTERCEPT_THREAT_FILTERS[0])[1];
    toast("已匯出 " + rows.length + " 封攔截信件（" + label + "）為 CSV。");
  } catch {
    toast("無法匯出攔截清單，請再試一次。");
  } finally {
    if (link) link.remove();
    if (url) {
      const created = url;
      // Give iOS Safari time to start reading the download before releasing it.
      setTimeout(() => URL.revokeObjectURL(created), 3000);
    }
  }
}

function interceptExportControls() {
  const box = el("div", null, { class: "intercept-export-controls", id: "interceptExportControls" });
  const group = el("div", null, { class: "intercept-threat-filters", role: "group", "aria-label": "依威脅類型篩選攔截信件" });
  const base = filterInterceptedEmails(mails.filter((item) => !item.trashed && item.classification.intercepted === true && matchesQuery(item)));
  const active = currentInterceptThreat();
  for (const [key, label] of INTERCEPT_THREAT_FILTERS) {
    const count = filterInterceptedEmails(base, { threatType: key }).length;
    const btn = el("button", null, {
      type: "button",
      class: "intercept-threat-pill" + (active === key ? " active" : ""),
      "data-threat-filter": key,
      "aria-pressed": active === key ? "true" : "false",
    });
    btn.appendChild(el("span", label));
    btn.appendChild(el("span", String(count), { class: "intercept-threat-count" }));
    btn.addEventListener("click", () => {
      filter = "intercept";
      interceptThreat = key;
      selected.clear();
      renderAll();
      const next = document.querySelector('[data-threat-filter="' + key + '"]');
      if (next) next.focus({ preventScroll: true });
    });
    group.appendChild(btn);
  }
  const rows = filterInterceptedEmails(visibleMails());
  const download = el("button", "⬇️ 匯出攔截清單（CSV）", { type: "button", class: "ms-btn intercept-export-btn", id: "exportInterceptedCsv" });
  if (!rows.length) download.disabled = true;
  download.addEventListener("click", exportInterceptedCsv);
  box.appendChild(group);
  box.appendChild(download);
  box.appendChild(el("p", "匯出目前顯示的 " + rows.length + " 封攔截信件；個人信箱與敏感資訊會自動脫敏。", { class: "intercept-export-note" }));
  return box;
}

function renderInterceptHeader(list) {
  if (!["intercept", "threat-scam", "threat-phishing", "threat-virus"].includes(filter)) return;
  const live = mails.filter((item) => !item.trashed && item.classification.intercepted);
  const scam = live.filter((item) => item.classification.threat_type === "scam").length;
  const phishing = live.filter((item) => item.classification.threat_type === "phishing").length;
  const virus = live.filter((item) => item.classification.threat_type === "virus").length;
  const card = el("section", null, { class: "ai-banner scam", id: "interceptStats" });
  card.appendChild(el("strong", "🛡️ 暗星攔截回報"));
  card.appendChild(el("p", "攔截 " + live.length + " 封 · 詐騙 " + scam + " 封 / 釣魚 " + phishing + " 封 / 病毒 " + virus + " 封"));
  card.appendChild(el("p", sourceLabel(), { class: "data-source-pill " + (importedReportActive ? "real" : "demo") }));
  card.appendChild(reportControls("intercept"));
  card.appendChild(weeklyDigestControls());
  card.appendChild(interceptExportControls());
  list.appendChild(card);
}

function renderUserReports(list) {
  if (filter !== "intercept") return;
  const reports = userReports.filter((report) => interceptThreat === "all" || report.threat_type === interceptThreat);
  const box = el("section", null, { class: "ai-banner" });
  box.appendChild(el("strong", "使用者送出的匿名威脅回報"));
  if (!userReports.length) box.appendChild(el("p", "尚無使用者回報。"));
  for (const report of reports) {
    box.appendChild(el("p", threatLabel(report.threat_type) + " · " + (report.sender_domain || "") + " · 風險分 " + report.risk_score));
  }
  list.appendChild(box);
}

function renderList() {
  const list = $("mailList");
  list.replaceChildren();
  renderInterceptHeader(list);
  const rows = visibleMails();
  if (!rows.length) {
    list.appendChild(el("p", filter === "trash" ? "垃圾桶是空的。" : "沒有符合的信件。", { class: "ms-muted" }));
    return;
  }
  for (const item of rows) {
    const row = el("article", null, { class: "mail-row " + (item.read ? "read" : "unread") });
    const avatar = el("button", selected.has(item.id) ? "✓" : senderName(item.raw).slice(0, 1), {
      type: "button",
      class: "sender-avatar",
      "aria-label": "選取信件",
    });
    avatar.style.background = selected.has(item.id) ? "#0f766e" : "#1e3a8a";
    avatar.addEventListener("click", (event) => {
      event.stopPropagation();
      if (selected.has(item.id)) selected.delete(item.id);
      else selected.add(item.id);
      renderBatch();
      renderList();
    });
    const lines = el("div", null, { class: "lines" });
    lines.appendChild(el("div", senderName(item.raw), { class: "sender" }));
    lines.appendChild(el("div", item.subject || "（無主旨）", { class: "subject" }));
    lines.appendChild(el("div", String(item.raw.body || "").replace(/\s+/g, " "), { class: "preview" }));
    const cat = item.classification.category;
    const badgeText = cat === "scam" ? BADGE.scam + " " + item.classification.risk_score + "分" : BADGE[cat];
    lines.appendChild(el("span", badgeText, { class: "badge " + cat }));
    if (item.classification.official_verified === true) lines.appendChild(officialBadge(item.classification));
    if (item.classification.risk_score >= 40 && item.classification.reasons[0]) {
      lines.appendChild(el("span", item.classification.reasons[0], { class: "badge scam" }));
    }
    if (item.trashed) {
      const restore = el("button", "還原至收件匣", { type: "button", class: "ms-btn" });
      restore.addEventListener("click", (event) => {
        event.stopPropagation();
        item.trashed = false;
        renderAll();
      });
      lines.appendChild(restore);
    }
    const meta = el("div", null, { class: "meta" });
    lines.appendChild(el("time", mailTime(item.raw), { class: "mail-time" }));
    const star = el("button", item.starred ? "★" : "☆", { type: "button", class: "star", "aria-label": "星號" });
    star.addEventListener("click", (event) => {
      event.stopPropagation();
      item.starred = !item.starred;
      renderList();
    });
    meta.appendChild(star);
    row.appendChild(avatar);
    row.appendChild(lines);
    row.appendChild(meta);
    row.addEventListener("click", () => openReading(item.id));
    if (["intercept", "threat-scam", "threat-phishing", "threat-virus"].includes(filter)) {
      const report = item.classification.darkstar_report || {};
      lines.appendChild(el("span", threatLabel(item.classification.threat_type) + " · 風險分 " + item.classification.risk_score + "/100", { class: "badge scam" }));
      for (const reason of item.classification.reasons || []) lines.appendChild(el("div", reason, { class: "preview" }));
      const q = report.quarantine_status || {};
      if (q.attachments_blocked) lines.appendChild(el("span", "附件已阻擋", { class: "badge scam" }));
      if (q.links_disabled) lines.appendChild(el("span", "連結已停用", { class: "badge scam" }));
      lines.appendChild(el("div", q.label || "已隔離：未下載附件／未點擊連結", { class: "preview" }));
    }
    list.appendChild(row);
  }
  renderUserReports(list);
}

function renderAll() {
  renderReportSource();
  renderFilters();
  renderDrawer();
  renderBatch();
  renderList();
}

function authLabel(value) {
  return value ? String(value) : "未提供";
}

function officialBadge(classification) {
  const badge = document.createElement("span");
  badge.setAttribute("class", "badge official");
  badge.textContent = "✅ 官方認證寄件者" + (classification.official_label ? " · " + classification.official_label : "");
  return badge;
}


function feedbackKey(userId) {
  return "darkstar-mail-shield-feedback:" + encodeURIComponent(userId);
}

function loadFeedback() {
  const empty = { trustedSenders: [], blockedSenders: [], corrections: [] };
  try {
    const raw = localStorage.getItem(feedbackKey(currentUser));
    if (!raw) return empty;
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object") return empty;
    const list = (value) => Array.isArray(value)
      ? [...new Set(value.filter((item) => typeof item === "string").map((item) => item.trim().toLowerCase()).filter(Boolean))]
      : [];
    const blockedSenders = list(data.blockedSenders);
    return {
      trustedSenders: list(data.trustedSenders).filter((item) => !blockedSenders.includes(item)),
      blockedSenders,
      corrections: Array.isArray(data.corrections)
        ? data.corrections.filter((item) => item && typeof item.email === "string" && (item.action === "trust" || item.action === "block") && typeof item.at === "string")
        : [],
    };
  } catch {
    return empty;
  }
}

function saveFeedback(data) {
  try {
    localStorage.setItem(feedbackKey(currentUser), JSON.stringify({
      trustedSenders: data.trustedSenders,
      blockedSenders: data.blockedSenders,
      corrections: data.corrections.slice(-200),
    }));
    return true;
  } catch {
    toast("無法儲存回饋，請確認瀏覽器允許本機儲存。");
    return false;
  }
}

function feedbackOptions() {
  const data = loadFeedback();
  return { trustedSenders: data.trustedSenders, blockedSenders: data.blockedSenders };
}

function classifyForUser(raw) {
  if (isImported(raw)) return importedClassification(raw);
  return classifyEmail(raw, feedbackOptions());
}

// Optional runtime configuration supplied by the hosting page. No key is stored or bundled.
function semanticConfig() {
  const config = globalThis.darkstarMailShieldSemantic;
  return config && typeof config === "object" ? config : null;
}

function refreshFeedbackViews() {
  const options = feedbackOptions();
  for (const item of mails) {
    item.classification = isImported(item.raw) ? importedClassification(item.raw, options) : classifyEmail(item.raw, options);
    item.classification.paid_fallback = false;
    item.semanticResult = null;
    item.semanticToken = (item.semanticToken || 0) + 1;
  }
  renderAll();
  renderFeedbackSettings();
  if (readingId) openReading(readingId);
}

function applyCorrection(id, action) {
  const item = mails.find((mail) => mail.id === id);
  if (!item) return;
  const email = (isImported(item.raw) && item.raw.sender_key)
    ? item.raw.sender_key
    : extractEmailAddress(item.raw.from || item.raw.fromAddress || "");
  if (!email) {
    toast("無法辨識寄件者信箱，未儲存回饋。");
    return;
  }
  const data = loadFeedback();
  data.trustedSenders = data.trustedSenders.filter((value) => value !== email);
  data.blockedSenders = data.blockedSenders.filter((value) => value !== email);
  if (action === "trust") data.trustedSenders.push(email);
  else data.blockedSenders.push(email);
  data.corrections.push({ email, action, at: new Date().toISOString() });
  if (!saveFeedback(data)) return;
  refreshFeedbackViews();
  if (action === "trust" && item.classification.intercepted) {
    toast("已記錄信任，但此信件未通過安全檢查，仍維持攔截。");
  } else {
    toast(action === "trust" ? "已加入我的信任寄件者。" : "已將寄件者改列為詐騙。");
  }
}


function feedbackSenderLabel(key) {
  let masked = "";
  if (key.startsWith("hash:")) {
    const current = mails.find((item) => item.raw.sender_key === key);
    if (current) masked = current.raw.sender_masked || "";
    if (!masked) {
      const saved = loadImportedReport(currentUser);
      const found = saved?.emails.find((email) => email.sender_key === key);
      if (found) masked = found.sender_masked || "";
    }
  }
  return formatFeedbackSenderLabel(key, masked);
}

function feedbackBackupError(message) {
  const notice = $("feedbackBackupError");
  notice.textContent = message;
  notice.hidden = false;
  toast(message);
  $("toast").classList.add("error");
}

function clearFeedbackBackupError() {
  $("feedbackBackupError").hidden = true;
  $("feedbackBackupError").textContent = "";
}

function downloadFeedbackBackup() {
  let url = "";
  try {
    const backup = exportFeedbackBackup(currentUser, loadFeedback());
    const blob = new Blob([JSON.stringify(backup, null, 2) + "\n"], { type: "application/json" });
    url = URL.createObjectURL(blob);
    const link = el("a", null, { href: url, download: "mail-shield-feedback-backup.json" });
    document.body.appendChild(link);
    link.click();
    link.remove();
    clearFeedbackBackupError();
    toast("已匯出目前使用者的信任／封鎖名單。");
  } catch (error) {
    feedbackBackupError(error instanceof Error ? error.message : "無法匯出信任名單。");
  } finally {
    if (url) {
      const created = url;
      setTimeout(() => URL.revokeObjectURL(created), 1000);
    }
  }
}

async function importFeedbackBackupFile(file) {
  if (!file) return;
  const user = currentUser;
  try {
    if (file.size > MAX_REPORT_BYTES) {
      feedbackBackupError("信任名單備份超過 5 MB 大小限制。");
      return;
    }
    const text = await file.text();
    if (user !== currentUser) {
      feedbackBackupError("使用者已切換，請重新匯入信任名單。");
      return;
    }
    const parsed = validateAndParseFeedbackBackup(text);
    if (!parsed.ok) {
      feedbackBackupError(parsed.error);
      return;
    }
    const saved = saveFeedback({
      trustedSenders: parsed.backup.trustedSenders,
      blockedSenders: parsed.backup.blockedSenders,
      corrections: parsed.backup.corrections,
    });
    if (!saved) {
      feedbackBackupError("無法儲存信任名單，原有名單未變更。");
      return;
    }
    clearFeedbackBackupError();
    refreshFeedbackViews();
    toast("已還原目前使用者的信任／封鎖名單。");
  } catch {
    feedbackBackupError("無法讀取信任名單備份，原有名單未變更。");
  }
}

function removeFeedback(email, kind) {
  const data = loadFeedback();
  if (kind === "trust") data.trustedSenders = data.trustedSenders.filter((value) => value !== email);
  else data.blockedSenders = data.blockedSenders.filter((value) => value !== email);
  if (!saveFeedback(data)) return;
  refreshFeedbackViews();
  toast("已移除，並重新檢測信件。");
}

function renderFeedbackSettings() {
  const data = loadFeedback();
  $("feedbackUser").textContent = "目前使用者：" + currentUser;
  const groups = [
    ["trustedSenderList", data.trustedSenders, "trust", "尚無個人信任寄件者。"],
    ["blockedSenderList", data.blockedSenders, "block", "尚無封鎖寄件者。"],
  ];
  for (const [id, entries, kind, emptyText] of groups) {
    const list = $(id);
    list.replaceChildren();
    if (!entries.length) {
      list.appendChild(el("li", emptyText, { class: "ms-muted" }));
      continue;
    }
    for (const email of entries) {
      const row = el("li", null, { class: "feedback-row", "data-email": email });
      const label = feedbackSenderLabel(email);
      row.appendChild(el("span", label));
      const button = el("button", "移除", { type: "button", class: "ms-btn", "aria-label": "移除 " + label });
      button.addEventListener("click", () => removeFeedback(email, kind));
      row.appendChild(button);
      list.appendChild(row);
    }
  }
}

function renderFeedbackButton(item, banner) {
  const c = item.classification;
  if (c.user_trusted && !c.official_verified) {
    banner.appendChild(el("p", "✅ 使用者個人信任寄件者"));
  }
  const risky = c.intercepted || c.category === "scam";
  const action = risky ? "trust" : "block";
  const button = el("button", risky ? "✅ 這不是詐騙（加入我的信任）" : "🚨 誤判，改列詐騙", {
    type: "button",
    class: "ms-btn feedback-btn",
    id: "feedbackAction",
    "data-action": action,
  });
  button.addEventListener("click", () => applyCorrection(item.id, action));
  banner.appendChild(el("div", null, { class: "feedback-actions" })).appendChild(button);
}

function renderSemanticStatus(item) {
  const bar = $("semanticStatus");
  if (isImported(item.raw)) {
    const c = item.classification;
    bar.replaceChildren();
    bar.appendChild(el("strong", "🧠 暗星語意研判"));
    let label;
    if (c.semantic_mode === "free_ai_semantic") label = "匯入回報：免費 AI 語意研判完成（$0 · 不切換付費 API）";
    else if (c.semantic_mode === "skipped_official_verified") label = "匯入回報：官方認證信件，已略過 AI 語意分析以節省免費額度";
    else if (c.semantic_mode === "skipped_safe") label = "匯入回報：安全信件，依設定略過 AI 語意分析";
    else label = "匯入回報：本機規則模式（$0 · 不切換付費 API）";
    bar.appendChild(el("p", label));
    if (c.semantic_reason) bar.appendChild(el("p", "原因：" + c.semantic_reason, { class: "ms-muted" }));
    return;
  }
  const result = item.semanticResult || null;
  bar.replaceChildren();
  bar.appendChild(el("strong", "🧠 暗星語意研判"));
  if (result?.ok && result.mode === "free_ai_semantic") {
    bar.appendChild(el("p", "免費 AI 語意研判完成（" + result.provider + " · $0 · 不切換付費 API）"));
    bar.appendChild(el("p", result.verdict.summary));
    if (result.verdict.reasons.length) {
      const ul = el("ul");
      for (const reason of result.verdict.reasons) ul.appendChild(el("li", reason));
      bar.appendChild(ul);
    }
  } else {
    const merged = mergeRuleAndSemanticVerdict(item.classification, result);
    const config = semanticConfig();
    const hasKey = Boolean(config && typeof config.apiKey === "string" && config.apiKey.trim());
    if (!hasKey && !result) {
      bar.appendChild(el("p", "本機規則模式，免費 AI 語意模組已就緒（$0 · 不切換付費 API）"));
    } else if (result) {
      bar.appendChild(el("p", merged.semantic_status_label + "（$0 · 不切換付費 API）"));
      bar.appendChild(el("p", "未使用 AI 結果：" + merged.semantic_reason, { class: "ms-muted" }));
    } else {
      bar.appendChild(el("p", "免費 AI 語意模組已就緒，尚未分析此信件（$0 · 不切換付費 API）"));
    }
    if (hasKey) {
      const button = el("button", "執行免費 AI 語意研判", { type: "button", class: "ms-btn" });
      button.addEventListener("click", () => runSemanticAnalysis(item, button));
      bar.appendChild(button);
    }
  }
}

async function runSemanticAnalysis(item, button) {
  const config = semanticConfig();
  if (!config) return;
  button.disabled = true;
  const user = currentUser;
  const token = (item.semanticToken || 0) + 1;
  item.semanticToken = token;
  const result = await analyzeEmailSemantics(item.raw, {
    provider: config.provider === undefined ? "groq" : config.provider,
    apiKey: config.apiKey,
    fetchImpl: config.fetchImpl,
    paid_fallback: config.paid_fallback === true,
  });
  if (user !== currentUser || item.semanticToken !== token || !mails.includes(item)) return;
  item.semanticResult = result;
  item.classification = mergeRuleAndSemanticVerdict(classifyForUser(item.raw), result);
  renderAll();
  if (readingId === item.id) openReading(item.id);
}


let importedReportActive = false;
let viewGeneration = 0;

function isImported(raw) {
  return Boolean(raw && raw.source === "real_scan_report" && raw.imported_classification);
}

function importedClassification(raw, options = feedbackOptions()) {
  return applyUserFeedbackToImportedEmail(raw, options).imported_classification;
}

function sourceLabel() {
  if (!importedReportActive) return "🧪 演練範例";
  const report = activeImportedReport;
  return "✅ 真實暗星掃描回報（最後掃描：" + formatShieldReportTime(report?.generated_at) + " · 共 " + (report?.emails.length || 0) + " 封）";
}

let activeImportedReport = null;

function showReportError(message) {
  const notice = $("reportImportError");
  notice.textContent = message;
  notice.hidden = false;
  toast(message);
  $("toast").classList.add("error");
}

function clearReportError() {
  $("reportImportError").hidden = true;
  $("reportImportError").textContent = "";
  $("toast").classList.remove("error");
}

function reportControls(prefix) {
  const box = el("div", null, { class: "report-controls" });
  const saved = loadImportedReport(currentUser);
  const add = (text, action, hidden = false) => {
    const button = el("button", text, { type: "button", class: "ms-btn", "data-report-action": action, "data-report-location": prefix });
    button.hidden = hidden;
    button.addEventListener("click", () => {
      if (action === "import") {
        closeDrawer();
        $("accountSheet").hidden = true;
        $("reportFileInput").click();
      } else if (action === "demo") {
        closeReading();
        loadDemo();
        closeDrawer();
        $("accountSheet").hidden = true;
      } else if (action === "view") {
        const report = loadImportedReport(currentUser);
        if (!report) {
          showReportError("找不到有效的已載入掃描回報。");
          renderAll();
          return;
        }
        activateImportedReport(report);
        closeDrawer();
        $("accountSheet").hidden = true;
      } else if (action === "clear") {
        const result = clearImportedReport(currentUser);
        if (!result.ok) {
          showReportError(result.error);
          return;
        }
        clearReportError();
        closeReading();
        loadDemo();
        toast("已清除目前使用者載入的掃描回報。");
      }
    });
    box.appendChild(button);
  };
  add("📂 匯入暗星掃描回報（shield-report.json）", "import");
  add("🧪 切回演練範例", "demo", !importedReportActive);
  add("✅ 檢視已載入真實回報", "view", importedReportActive || !saved);
  add("🗑️ 清除已載入回報", "clear", !saved && !importedReportActive);
  return box;
}

function renderReportSource() {
  const pill = $("dataSourcePill");
  if (!pill) return;
  pill.textContent = sourceLabel();
  pill.className = "data-source-pill " + (importedReportActive ? "real" : "demo");
  for (const [id, prefix] of [["drawerReportControls", "drawer"], ["settingsReportControls", "settings"]]) {
    $(id).replaceChildren(reportControls(prefix));
  }
}

function activateImportedReport(report) {
  viewGeneration += 1;
  closeReading();
  importedReportActive = true;
  activeImportedReport = report;
  const options = feedbackOptions();
  mails = report.emails.map((email) => ({
    id: email.id,
    subject: email.subject,
    raw: email,
    classification: importedClassification(email, options),
    trashed: false,
    read: false,
    starred: false,
  }));
  selected.clear();
  filter = "all";
  renderAll();
}

async function importReportFile(file) {
  if (!file) return;
  const user = currentUser;
  try {
    if (file.size > MAX_REPORT_BYTES) {
      showReportError("掃描回報超過 5 MB 大小限制。");
      return;
    }
    const text = await file.text();
    if (user !== currentUser) {
      showReportError("使用者已切換，請重新匯入掃描回報。");
      return;
    }
    const parsed = validateAndParseShieldReport(text);
    if (!parsed.ok) {
      showReportError(parsed.error);
      return;
    }
    const saved = saveImportedReport(user, parsed.report);
    if (!saved.ok) {
      showReportError(saved.error);
      return;
    }
    clearReportError();
    activateImportedReport(saved.report);
    toast("已匯入暗星掃描回報，共 " + saved.report.emails.length + " 封。");
  } catch {
    showReportError("無法讀取掃描回報檔案，原有資料未變更。");
  }
}

function switchReportUser() {
  closeReading();
  clearReportError();
  importedReportActive = false;
  activeImportedReport = null;
  loadDemo();
}


function openReading(id) {
  const item = mails.find((mail) => mail.id === id);
  if (!item) return;
  readingId = id;
  item.read = true;
  $("readingView").hidden = false;
  $("readSubject").textContent = item.subject || "（無主旨）";
  $("readStar").textContent = item.starred ? "★" : "☆";
  const banner = $("aiBanner");
  banner.className = "ai-banner " + item.classification.category;
  banner.replaceChildren();
  const cat = item.classification.category;
  if (item.classification.official_verified === true) {
    banner.className = "ai-banner official";
    banner.appendChild(officialBadge(item.classification));
    banner.appendChild(el("p", item.classification.darkstar_report?.summary || ""));
  } else if (cat === "scam") {
    banner.appendChild(el("strong", "🚨 暗星 AI 高風險警示 · 風險分 " + item.classification.risk_score + "/100"));
    const ul = el("ul");
    for (const reason of item.classification.reasons) ul.appendChild(el("li", reason));
    banner.appendChild(ul);
    banner.appendChild(el("p", "建議隔離／確認後移至垃圾桶，絕不自動永久刪除"));
  } else if (cat === "bank" || cat === "school") {
    banner.appendChild(el("strong", (cat === "bank" ? "🏦 銀行重要通知" : "🎓 學校通知")));
    banner.appendChild(el("p", "請確認寄件網域後再處理，不要提供密碼或驗證碼。"));
  } else {
    banner.appendChild(el("span", (BADGE[cat] || "") + " · 風險分 " + item.classification.risk_score + "/100 · paid_fallback: false"));
  }
  renderFeedbackButton(item, banner);
  renderSemanticStatus(item);
  const header = $("readHeader");
  header.replaceChildren();
  header.appendChild(el("span", item.classification.category_label, { class: "badge " + cat }));
  if (item.classification.official_verified === true) header.appendChild(officialBadge(item.classification));
  header.appendChild(el("p", senderName(item.raw) + " <" + senderAddress(item.raw) + ">"));
  header.appendChild(el("p", "收信時間：" + mailTime(item.raw) + "（台北時間）", { class: "mail-time" }));
  header.appendChild(el("p", "SPF " + authLabel(item.raw.spf) + " · DKIM " + authLabel(item.raw.dkim) + " · DMARC " + authLabel(item.raw.dmarc)));
  $("readBody").textContent = String(item.raw.body || "");
  const attachments = $("readAttachments");
  attachments.replaceChildren();
  for (const name of item.raw.attachments || []) {
    const danger = /\.(exe|scr|zip|bat|js|vbs|iso|apk|docm)$/i.test(name) || /\.(exe|scr|zip)$/i.test(name);
    attachments.appendChild(el("span", name, { class: danger ? "attach danger" : "attach" }));
  }
  updateReplyControls();
  renderList();
}

function closeReading() {
  $("readingView").hidden = true;
  readingId = "";
  clearReplyPreview();
}

function openDrawer() {
  $("navDrawer").classList.add("open");
  $("drawerScrim").hidden = false;
}
function closeDrawer() {
  $("navDrawer").classList.remove("open");
  $("drawerScrim").hidden = true;
}

function showSheet(tab) {
  $("accountSheet").hidden = false;
  for (const btn of document.querySelectorAll(".sheet-tab")) {
    btn.setAttribute("aria-selected", btn.getAttribute("data-sheet") === tab ? "true" : "false");
  }
  $("panel-settings").hidden = tab !== "settings";
  $("panel-tutorial").hidden = tab !== "tutorial";
  $("panel-account").hidden = tab !== "account";
  renderFeedbackSettings();
  closeDrawer();
}

async function addClassified(raw) {
  const classification = classifyForUser(raw);
  const summary = await summarizeWithFreeAi(raw, { classification, paid_fallback: false });
  classification.ai_summary = summary.ai_summary;
  classification.paid_fallback = false;
  mails.push({
    id: raw.id || ("mail-" + (mails.length + 1) + "-" + Date.now()),
    subject: raw.subject || "",
    raw,
    classification,
    trashed: false,
    read: false,
    starred: false,
  });
}

async function loadDemo() {
  const generation = ++viewGeneration;
  importedReportActive = false;
  activeImportedReport = null;
  mails = [];
  selected.clear();
  for (const sample of DEMO_MAILS) {
    await addClassified(sample);
    if (generation !== viewGeneration) return;
  }
  filter = "all";
  renderAll();
}

function beginTrash(ids) {
  const result = guard.requestMoveToTrash(ids);
  if (!result.ok) {
    toast("請先選取要移至垃圾桶的信件。");
    return;
  }
  pendingToken = result.confirmationToken;
  $("deleteModal").hidden = false;
  $("confirmText").textContent = "已選取 " + result.selectedCount + " 封。僅移至垃圾桶，不會永久刪除。";
  const list = $("confirmSubjects");
  list.replaceChildren();
  for (const id of ids) {
    const item = mails.find((mail) => mail.id === id);
    if (item) list.appendChild(el("li", item.subject || "（無主旨）"));
  }
}

function previewReport() {
  const signals = [];
  for (const id of pendingReportIds) {
    const item = mails.find((mail) => mail.id === id);
    if (item) signals.push(buildAnonymizedScamSignal(item.raw, item.classification, pickedThreat));
  }
  $("reportPreview").textContent = JSON.stringify(signals, null, 2);
}

function showReport(ids) {
  if (!ids.length) { toast("請先選取要回報的信件。"); return; }
  pendingReportIds = ids.slice();
  const first = mails.find((mail) => mail.id === ids[0]);
  const detected = first?.classification?.threat_type;
  pickedThreat = ["scam", "phishing", "virus"].includes(detected) ? detected : "scam";
  previewReport();
  $("reportModal").hidden = false;
}

function applyAccountBinding() {
  const session = readSessionUser();
  const founder = getDefaultAccountBinding(currentUser) || getDefaultAccountBinding(session);
  const note = $("founderBinding");
  const saved = loadUserState();
  $("appPassword").value = "";
  if (saved?.email) {
    $("emailAddress").value = saved.email;
    $("provider").value = saved.provider || "gmail";
  } else if (founder && currentUser.trim().toLowerCase() === "n_950143@hotmail.com") {
    $("provider").value = founder.provider;
    $("emailAddress").value = founder.email_address;
  } else {
    $("emailAddress").value = "";
    $("provider").value = "gmail";
  }
  if (note) {
    const show = Boolean(getDefaultAccountBinding(currentUser));
    note.hidden = !show;
    note.textContent = show ? getDefaultAccountBinding(currentUser).status_label : "";
  }
  refreshPasswordBadge();
}

function automationKey(userId) {
  return "mail-shield-automation:" + String(userId ?? "").trim().toLowerCase();
}

function loadAutomationSettings() {
  try {
    const raw = localStorage.getItem(automationKey(currentUser));
    if (raw) return normalizeMailAutomationSettings(JSON.parse(raw), currentUser);
  } catch {}
  return getDefaultMailAutomationSettings(currentUser);
}

let pendingReply = null;
let pendingCompose = null;

function selectedReplyMode() {
  for (const radio of document.querySelectorAll('input[name="replyMode"]')) {
    if (radio.checked) return radio.value;
  }
  return "draft_only";
}

function renderAutomationSettings() {
  const settings = loadAutomationSettings();
  for (const radio of document.querySelectorAll('input[name="replyMode"]')) {
    radio.checked = radio.value === settings.reply_mode;
  }
  $("replyAllowlist").value = settings.reply_allowlist.join("\n");
  $("replyAllowlistBox").hidden = settings.reply_mode !== "allowlist_auto_reply";
  $("allowComposeSend").checked = settings.allow_compose_send === true;
  $("automationStatus").textContent = "";
}

function clearReplyPreview() {
  pendingReply = null;
  $("replyPreview").hidden = true;
  $("replyTo").textContent = "";
  $("replySubject").textContent = "";
  $("replyBody").textContent = "";
}

function updateReplyControls() {
  clearReplyPreview();
  $("replyStatus").textContent = "";
  const item = mails.find((mail) => mail.id === readingId);
  const button = $("readReply");
  const warning = $("replyWarning");
  button.textContent = "✨ 請暗星擬回覆";
  warning.hidden = true;
  warning.textContent = "";
  if (!item) {
    button.disabled = true;
    button.setAttribute("aria-disabled", "true");
    return;
  }
  const settings = loadAutomationSettings();
  let policy = evaluateDarkstarReplyPolicy(item.raw, item.classification, settings);
  if (policy.allowed) {
    const fresh = evaluateDarkstarReplyPolicy(item.raw, classifyForUser(item.raw), settings);
    if (!fresh.allowed) policy = fresh;
  }
  button.disabled = !policy.allowed;
  button.setAttribute("aria-disabled", policy.allowed ? "false" : "true");
  if (policy.action === "blocked_high_risk") {
    warning.textContent = "高風險威脅信件禁止回覆";
    warning.hidden = false;
  } else if (policy.action === "disabled") {
    button.textContent = "已關閉暗星回信";
    $("replyStatus").textContent = policy.reason;
  }
}

function clearComposePreview() {
  pendingCompose = null;
  $("composePreview").hidden = true;
  $("composePreviewTo").textContent = "";
  $("composePreviewSubject").textContent = "";
  $("composePreviewBody").value = "";
  $("composeConfirm").disabled = true;
}

function closeCompose() {
  clearComposePreview();
  $("composeModal").hidden = true;
  $("composeDisabledModal").hidden = true;
  $("composeTo").value = "";
  $("composeSubject").value = "";
  $("composeBrief").value = "";
  $("composeStatus").textContent = "";
}

function openCompose() {
  closeDrawer();
  closeCompose();
  if (loadAutomationSettings().allow_compose_send !== true) {
    $("composeDisabledModal").hidden = false;
    return;
  }
  $("composeModal").hidden = false;
}

function composeError(code) {
  const messages = {
    COMPOSE_DISABLED: "目前未開啟暗星寄信開關",
    INVALID_RECIPIENT: "請輸入有效的收件者電子郵件。",
    SUBJECT_REQUIRED: "請輸入主旨。",
    BRIEF_REQUIRED: "請輸入需求重點。",
    BODY_REQUIRED: "內文不可空白。",
    PREVIEW_REQUIRED: "請先產生預覽草稿。",
    CONFIRMATION_REQUIRED: "請再次確認後才寄出。",
    CONFIRMATION_TOKEN_MISMATCH: "確認資料不符，請重新產生預覽草稿。",
    PREVIEW_CHANGED: "草稿已變更，請重新產生預覽草稿。",
  };
  return messages[code] || "無法完成，請重新產生預覽草稿。";
}

function bindAutomation() {
  renderAutomationSettings();

  for (const radio of document.querySelectorAll('input[name="replyMode"]')) {
    radio.addEventListener("change", () => {
      $("replyAllowlistBox").hidden = selectedReplyMode() !== "allowlist_auto_reply";
    });
  }

  $("saveAutomation").addEventListener("click", () => {
    const settings = normalizeMailAutomationSettings({
      reply_mode: selectedReplyMode(),
      reply_allowlist: $("replyAllowlist").value,
      allow_compose_send: $("allowComposeSend").checked === true,
      paid_fallback: false,
    }, currentUser);
    try {
      localStorage.setItem(automationKey(currentUser), JSON.stringify(settings));
    } catch {
      $("automationStatus").textContent = "無法儲存設定。";
      return;
    }
    renderAutomationSettings();
    $("automationStatus").textContent = "已儲存目前使用者的回信與寄信設定。";
    closeCompose();
    if (readingId) updateReplyControls();
  });

  $("previewUser").addEventListener("change", () => {
    closeCompose();
    clearReplyPreview();
    renderAutomationSettings();
    if (readingId) updateReplyControls();
  });

  $("readReply").addEventListener("click", () => {
    const item = mails.find((mail) => mail.id === readingId);
    if (!item) return;
    const draft = createDarkstarReplyDraft(item.raw, item.classification, loadAutomationSettings(), feedbackOptions());
    if (!draft.ok) {
      clearReplyPreview();
      updateReplyControls();
      $("replyStatus").textContent = draft.reason;
      return;
    }
    pendingReply = { draft, user: currentUser, id: item.id };
    $("replyTo").textContent = "收件者：" + draft.to;
    $("replySubject").textContent = "主旨：" + draft.subject;
    $("replyBody").textContent = draft.body_preview;
    $("replyPreview").hidden = false;
    $("replyStatus").textContent = draft.mode === "draft_only_non_allowlist"
      ? "寄件者不在信任白名單，僅允許擬草稿確認後再寄"
      : "請確認草稿內容。";
  });

  $("replyCancel").addEventListener("click", () => {
    clearReplyPreview();
    $("replyStatus").textContent = "已取消回覆草稿。";
  });

  $("replyConfirm").addEventListener("click", () => {
    if (!pendingReply || pendingReply.user !== currentUser || pendingReply.id !== readingId) {
      clearReplyPreview();
      $("replyStatus").textContent = "請先產生回覆草稿。";
      return;
    }
    const item = mails.find((mail) => mail.id === readingId);
    const settings = loadAutomationSettings();
    const policy = item ? evaluateDarkstarReplyPolicy(item.raw, item.classification, settings) : null;
    if (!policy || !policy.allowed) {
      updateReplyControls();
      return;
    }
    const result = confirmDarkstarReply(pendingReply.draft, {
      confirmed: true,
      confirmationToken: pendingReply.draft.confirmation_token,
    }, settings);
    clearReplyPreview();
    $("replyStatus").textContent = result.ok
      ? "已確認回覆草稿（離線預覽，未實際寄出）。"
      : (result.reason || composeError(result.code));
  });

  $("quickCompose").addEventListener("click", openCompose);
  $("drawerCompose").addEventListener("click", openCompose);
  $("closeComposeDisabled").addEventListener("click", closeCompose);
  $("composeCancel").addEventListener("click", closeCompose);
  $("composeGoSettings").addEventListener("click", () => {
    closeCompose();
    showSheet("settings");
    $("automationSettings").scrollIntoView({ block: "start" });
  });

  for (const id of ["composeTo", "composeSubject", "composeBrief"]) {
    $(id).addEventListener("input", () => {
      clearComposePreview();
      $("composeStatus").textContent = "";
    });
  }

  $("composeGenerate").addEventListener("click", () => {
    clearComposePreview();
    const draft = createComposePreviewDraft({
      to: $("composeTo").value,
      subject: $("composeSubject").value,
      brief: $("composeBrief").value,
    }, loadAutomationSettings());
    if (!draft.ok) {
      $("composeStatus").textContent = composeError(draft.code);
      return;
    }
    pendingCompose = { draft, user: currentUser };
    $("composePreviewTo").textContent = "收件者：" + draft.to;
    $("composePreviewSubject").textContent = "主旨：" + draft.subject;
    $("composePreviewBody").value = draft.body_preview;
    $("composePreview").hidden = false;
    $("composeConfirm").disabled = false;
    $("composeStatus").textContent = "已產生預覽草稿，尚未寄出。";
  });

  $("composeConfirm").addEventListener("click", () => {
    const pending = pendingCompose && pendingCompose.user === currentUser ? pendingCompose.draft : null;
    const result = confirmComposeSend(pending, {
      confirmed: true,
      confirmationToken: pending ? pending.confirmation_token : "",
      body_preview: $("composePreviewBody").value,
    }, loadAutomationSettings());
    if (!result.ok) {
      $("composeStatus").textContent = composeError(result.code);
      return;
    }
    clearComposePreview();
    $("composeStatus").textContent = "已確認新郵件（離線預覽，未實際寄出）。";
    toast("已確認新郵件，離線預覽未實際寄出。");
  });
}

function bind() {
  if ($("previewUser")) $("previewUser").value = currentUser;
  updateAccountIndicator();
  applyAccountBinding();
  const saved = loadUserState();
  if (saved?.email) $("emailAddress").value = saved.email;
  if (saved?.provider) $("provider").value = saved.provider;

  $("menuBtn").addEventListener("click", openDrawer);
  $("drawerScrim").addEventListener("click", closeDrawer);
  $("userAvatar").addEventListener("click", () => showSheet("settings"));
  $("openSettings").addEventListener("click", () => showSheet("settings"));
  $("openTutorial").addEventListener("click", () => showSheet("tutorial"));
  $("openCustom").addEventListener("click", () => { $("customSheet").hidden = false; closeDrawer(); });
  $("closeSheet").addEventListener("click", () => { $("accountSheet").hidden = true; });
  $("closeCustom").addEventListener("click", () => { $("customSheet").hidden = true; });
  $("closeReport").addEventListener("click", () => { $("reportModal").hidden = true; });
  for (const btn of document.querySelectorAll("[data-threat]")) {
    btn.addEventListener("click", () => {
      pickedThreat = btn.getAttribute("data-threat");
      previewReport();
    });
  }
  $("submitReport").addEventListener("click", () => {
    for (const id of pendingReportIds) {
      const item = mails.find((mail) => mail.id === id);
      if (!item) continue;
      userReports.push(buildAnonymizedScamSignal(item.raw, item.classification, pickedThreat));
    }
    $("reportModal").hidden = true;
    filter = "intercept";
    renderAll();
    toast("已加入暗星攔截回報，內容僅含匿名特徵。");
  });

  for (const tab of document.querySelectorAll(".sheet-tab")) {
    tab.addEventListener("click", () => showSheet(tab.getAttribute("data-sheet")));
  }
  for (const tab of document.querySelectorAll(".ms-subtab")) {
    tab.addEventListener("click", () => {
      const guide = tab.getAttribute("data-guide");
      for (const other of document.querySelectorAll(".ms-subtab")) other.setAttribute("aria-selected", other === tab ? "true" : "false");
      $("guide-gmail").hidden = guide !== "gmail";
      $("guide-outlook").hidden = guide !== "outlook";
    });
  }

  $("searchInput").addEventListener("input", () => {
    query = $("searchInput").value.trim().toLowerCase();
    $("clearSearch").hidden = query.length === 0;
    renderList();
  });
  $("clearSearch").addEventListener("click", () => {
    $("searchInput").value = "";
    query = "";
    $("clearSearch").hidden = true;
    renderList();
  });

  $("previewUser").addEventListener("change", () => {
    currentUser = $("previewUser").value;
    $("appPassword").value = "";
    $("envelopePreview").textContent = "";
    applyAccountBinding();
    updateAccountIndicator();
    $("settingsStatus").textContent = "已切換本機預覽使用者，綁定狀態彼此隔離。";
    clearFeedbackBackupError();
    if (importedReportActive) switchReportUser();
    refreshFeedbackViews();
  });

  $("appPassword").addEventListener("input", refreshPasswordBadge);
  $("appPassword").addEventListener("paste", () => setTimeout(refreshPasswordBadge, 0));
  $("togglePassword").addEventListener("click", () => {
    $("appPassword").type = $("appPassword").type === "password" ? "text" : "password";
  });
  $("testConnection").addEventListener("click", () => {
    $("settingsStatus").textContent = "離線草稿：尚未連接真實 IMAP，因此不會顯示連線成功。";
  });
  $("encryptSave").addEventListener("click", async () => {
    const check = validateAppPassword($("appPassword").value);
    if (!check.valid) {
      $("settingsStatus").textContent = "應用程式密碼格式不符，未儲存。";
      return;
    }
    const plain = normalizeAppPassword($("appPassword").value);
    try {
      const envelope = await encryptPassword(plain);
      $("appPassword").value = "";
      refreshPasswordBadge();
      memoryEnvelopes.set(currentUser, envelope);
      const provider = $("provider").value;
      const preset = PROVIDERS[provider] || PROVIDERS.custom;
      saveUserState({
        provider,
        email: $("emailAddress").value.trim(),
        imap_host: provider === "custom" ? $("imapHost").value.trim() : preset.host,
        imap_port: provider === "custom" ? Number($("imapPort").value || 993) : preset.port,
        encrypted_app_password_ciphertext: envelope.ciphertext,
        encrypted_app_password_iv: envelope.iv,
        encrypted_app_password_auth_tag: envelope.auth_tag,
        encryption_key_version: 1,
      });
      $("envelopePreview").textContent = JSON.stringify({
        encrypted_app_password_ciphertext: envelope.ciphertext,
        encrypted_app_password_iv: envelope.iv,
        encrypted_app_password_auth_tag: envelope.auth_tag,
        note: "僅保存加密信封，明文已清除。金鑰只留在記憶體。",
      }, null, 2);
      $("settingsStatus").textContent = "已加密儲存目前使用者的綁定資料。";
    } catch {
      $("appPassword").value = "";
      $("settingsStatus").textContent = "此瀏覽器無法使用 Web Crypto，未儲存密碼。";
    }
  });
  $("unbind").addEventListener("click", () => {
    memoryEnvelopes.delete(currentUser);
    localStorage.removeItem(storageKey(currentUser));
    $("appPassword").value = "";
    $("emailAddress").value = "";
    $("envelopePreview").textContent = "";
    refreshPasswordBadge();
    $("settingsStatus").textContent = "已解除目前使用者的綁定。";
  });

  $("demoScan").addEventListener("click", async () => {
    await loadDemo();
    $("accountSheet").hidden = true;
  });
  $("customScan").addEventListener("click", async () => {
    const text = $("customMail").value;
    if (importedReportActive) await loadDemo();
    await addClassified({
      id: "custom-" + (mails.length + 1),
      from: "tester@example.com",
      subject: text.split("\n")[0] || "自訂測試信",
      body: text,
      received_at: new Date().toISOString(),
      time: "剛剛",
    });
    $("customSheet").hidden = true;
    renderAll();
  });

  $("cancelSelect").addEventListener("click", () => { selected.clear(); renderAll(); });
  $("batchTrash").addEventListener("click", () => beginTrash([...selected]));
  $("batchReport").addEventListener("click", () => showReport([...selected]));
  $("readBack").addEventListener("click", closeReading);
  $("readTrash").addEventListener("click", () => { if (readingId) beginTrash([readingId]); });
  $("readReport").addEventListener("click", () => { if (readingId) showReport([readingId]); });
  $("readStar").addEventListener("click", () => {
    const item = mails.find((mail) => mail.id === readingId);
    if (!item) return;
    item.starred = !item.starred;
    $("readStar").textContent = item.starred ? "★" : "☆";
    renderList();
  });
  $("cancelTrash").addEventListener("click", () => { $("deleteModal").hidden = true; pendingToken = ""; });
  $("step2Trash").addEventListener("click", () => {
    const result = guard.confirmMoveToTrash({ confirmed: true, confirmationToken: pendingToken });
    if (!result.ok) {
      $("deleteStatus").textContent = "尚未完成確認，沒有移動任何信件。";
      return;
    }
    for (const id of result.movedIds) {
      const item = mails.find((mail) => mail.id === id);
      if (item) item.trashed = true;
    }
    selected.clear();
    pendingToken = "";
    $("deleteModal").hidden = true;
    closeReading();
    toast("已移至垃圾桶，可復原，沒有永久刪除。");
    renderAll();
  });

  $("scanFab").addEventListener("click", async () => {
    if (!mails.length && !importedReportActive) await loadDemo();
    else {
      for (const item of mails) {
        item.classification = classifyForUser(item.raw);
        item.semanticResult = null;
        item.semanticToken = (item.semanticToken || 0) + 1;
        item.classification.paid_fallback = false;
      }
      renderAll();
    }
    const scam = mails.filter((item) => !item.trashed && item.classification.category === "scam").length;
    toast("已完成掃描：" + mails.length + " 封信件 · " + scam + " 封高風險詐騙 · 免費規則引擎（$0）");
  });

  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === feedbackKey(currentUser)) refreshFeedbackViews();
  });
  $("reportFileInput").addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files && input.files[0];
    input.value = "";
    await importReportFile(file);
  });
  $("exportFeedbackBackup").addEventListener("click", downloadFeedbackBackup);
  $("importFeedbackBackup").addEventListener("click", () => $("feedbackBackupInput").click());
  $("feedbackBackupInput").addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files && input.files[0];
    input.value = "";
    await importFeedbackBackupFile(file);
  });
  bindAutomation();
  refreshPasswordBadge();
  renderFeedbackSettings();
  loadDemo();
}

bind();
