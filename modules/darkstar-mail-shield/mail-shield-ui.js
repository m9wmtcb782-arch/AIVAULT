import {
  normalizeAppPassword,
  validateAppPassword,
  classifyEmail,
  createTwoStepDeleteGuard,
  buildAnonymizedScamSignal,
  summarizeWithFreeAi,
  extractEmailAddress,
} from "./classifier-engine.mjs";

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
];

const PILLS = [
  ["all", "全部"],
  ["scam", "詐騙"],
  ["bank", "銀行"],
  ["school", "學校"],
  ["ads", "廣告"],
  ["general", "一般"],
  ["trash", "垃圾桶"],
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
    id: "demo-scam",
    from: "安全中心 <alert@bank-safe-account.example>",
    replyTo: "收款 <pay@other-wallet.example>",
    subject: "帳號將停權，請立即匯款",
    body: "請立即匯款到安全帳戶，或點擊 https://bit.ly/fake-verify 點擊驗證。",
    attachments: ["invoice.pdf.exe"],
    spf: "fail",
    dkim: "fail",
    dmarc: "fail",
    time: "17:05",
    messageId: "<demo-scam@example>",
  },
  {
    id: "demo-scam-2",
    from: "包裹通知 <fee@parcel-redelivery-fee.example>",
    subject: "包裹待領，請點擊驗證",
    body: "您的包裹需要重新投遞，請立即點擊驗證 https://reurl.cc/demo",
    attachments: ["label.zip"],
    time: "16:42",
    messageId: "<demo-scam-2@example>",
  },
  {
    id: "demo-bank",
    from: "玉山銀行 <notice@esunbank.example>",
    subject: "銀行通知：本月對帳單已產生",
    body: "您的信用卡帳單已可於網路銀行查看。",
    spf: "pass",
    dkim: "pass",
    dmarc: "pass",
    time: "15:20",
    messageId: "<demo-bank@example>",
  },
  {
    id: "demo-school",
    from: "教務處 <office@school.example>",
    subject: "學校通知：期末成績與家長座談",
    body: "請家長查看本學期成績，並留意課程說明。",
    time: "昨天",
    messageId: "<demo-school@example>",
  },
  {
    id: "demo-ads",
    from: "商店 <promo@shop.example>",
    subject: "限時優惠 newsletter",
    body: "本週折扣 30% off。若不想再收到，請取消訂閱 unsubscribe。",
    time: "昨天",
    messageId: "<demo-ads@example>",
  },
  {
    id: "demo-general",
    from: "王小明 <ming@example.com>",
    subject: "明天會議資料",
    body: "附件是明天會議的討論重點，請先看過。",
    time: "週一",
    messageId: "<demo-general@example>",
  },
];

const memoryEnvelopes = new Map();
let cryptoKey = null;
let currentUser = "preview-user-a";
let mails = [];
let filter = "all";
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

function visibleMails() {
  return mails.filter((item) => inFolder(item, filter) && matchesQuery(item));
}

function counts() {
  const out = { all: 0, scam: 0, bank: 0, school: 0, ads: 0, general: 0, trash: 0 };
  for (const item of mails) {
    if (item.trashed) out.trash += 1;
    else {
      out.all += 1;
      out[item.classification.category] += 1;
    }
  }
  return out;
}

function setFolder(next) {
  filter = next;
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

function renderList() {
  const list = $("mailList");
  list.replaceChildren();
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
    meta.appendChild(el("div", item.raw.time || ""));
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
    list.appendChild(row);
  }
}

function renderAll() {
  renderFilters();
  renderDrawer();
  renderBatch();
  renderList();
}

function authLabel(value) {
  return value ? String(value) : "未提供";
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
  if (cat === "scam") {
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
  const header = $("readHeader");
  header.replaceChildren();
  header.appendChild(el("span", item.classification.category_label, { class: "badge " + cat }));
  header.appendChild(el("p", senderName(item.raw) + " <" + senderAddress(item.raw) + "> · " + (item.raw.time || "")));
  header.appendChild(el("p", "SPF " + authLabel(item.raw.spf) + " · DKIM " + authLabel(item.raw.dkim) + " · DMARC " + authLabel(item.raw.dmarc)));
  $("readBody").textContent = String(item.raw.body || "");
  const attachments = $("readAttachments");
  attachments.replaceChildren();
  for (const name of item.raw.attachments || []) {
    const danger = /\.(exe|scr|zip|bat|js|vbs|iso|apk|docm)$/i.test(name) || /\.(exe|scr|zip)$/i.test(name);
    attachments.appendChild(el("span", name, { class: danger ? "attach danger" : "attach" }));
  }
  renderList();
}

function closeReading() {
  $("readingView").hidden = true;
  readingId = "";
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
  closeDrawer();
}

async function addClassified(raw) {
  const classification = classifyEmail(raw);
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
  mails = [];
  selected.clear();
  for (const sample of DEMO_MAILS) await addClassified(sample);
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

function showReport(ids) {
  const signals = [];
  for (const id of ids) {
    const item = mails.find((mail) => mail.id === id);
    if (item) signals.push(buildAnonymizedScamSignal(item.raw, item.classification));
  }
  $("reportPreview").textContent = JSON.stringify(signals, null, 2);
  $("reportModal").hidden = false;
}

function bind() {
  updateAccountIndicator();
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
    const state = loadUserState();
    $("emailAddress").value = state?.email || "";
    $("provider").value = state?.provider || "gmail";
    updateAccountIndicator();
    $("settingsStatus").textContent = "已切換本機預覽使用者，綁定狀態彼此隔離。";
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
    await addClassified({
      id: "custom-" + (mails.length + 1),
      from: "tester@example.com",
      subject: text.split("\n")[0] || "自訂測試信",
      body: text,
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
    if (!mails.length) await loadDemo();
    else {
      for (const item of mails) {
        item.classification = classifyEmail(item.raw);
        item.classification.paid_fallback = false;
      }
      renderAll();
    }
    const scam = mails.filter((item) => !item.trashed && item.classification.category === "scam").length;
    toast("已完成掃描：" + mails.length + " 封信件 · " + scam + " 封高風險詐騙 · 免費規則引擎（$0）");
  });

  refreshPasswordBadge();
  loadDemo();
}

bind();
