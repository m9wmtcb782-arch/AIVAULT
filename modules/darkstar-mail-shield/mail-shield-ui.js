import {
  normalizeAppPassword,
  validateAppPassword,
  classifyEmail,
  createTwoStepDeleteGuard,
  buildAnonymizedScamSignal,
  summarizeWithFreeAi,
} from "./classifier-engine.mjs";

const PROVIDERS = {
  gmail: { host: "imap.gmail.com", port: 993 },
  outlook: { host: "outlook.office365.com", port: 993 },
  hotmail: { host: "outlook.office365.com", port: 993 },
  custom: { host: "", port: 993 },
};

const FILTERS = [
  ["all", "全部"],
  ["scam", "疑似詐騙／釣魚"],
  ["bank", "銀行通知"],
  ["school", "學校通知"],
  ["ads", "廣告／垃圾郵件"],
  ["general", "一般重要信件"],
];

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
    messageId: "<demo-scam@example>",
  },
  {
    id: "demo-bank",
    from: "玉山銀行 <notice@esunbank.example>",
    subject: "銀行通知：本月對帳單已產生",
    body: "您的信用卡帳單已可於網路銀行查看。",
    messageId: "<demo-bank@example>",
  },
  {
    id: "demo-school",
    from: "教務處 <office@school.example>",
    subject: "學校通知：期末成績與家長座談",
    body: "請家長查看本學期成績，並留意課程說明。",
    messageId: "<demo-school@example>",
  },
  {
    id: "demo-ads",
    from: "商店 <promo@shop.example>",
    subject: "限時優惠 newsletter",
    body: "本週折扣 30% off。若不想再收到，請取消訂閱 unsubscribe。",
    messageId: "<demo-ads@example>",
  },
  {
    id: "demo-general",
    from: "王小明 <ming@example.com>",
    subject: "明天會議資料",
    body: "附件是明天會議的討論重點，請先看過。",
    messageId: "<demo-general@example>",
  },
];

const memoryEnvelopes = new Map();
let cryptoKey = null;
let currentUser = "preview-user-a";
let mails = [];
let filter = "all";
let pendingToken = "";
const guard = createTwoStepDeleteGuard();
const selected = new Set();

function $(id) {
  return document.getElementById(id);
}

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

function storageKey(userId) {
  return "mail-shield-preview:" + userId;
}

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
  const label = sessionId
    ? "目前登入帳號：" + sessionId + "；本機預覽命名空間：" + currentUser
    : "尚未讀到登入工作階段；目前本機預覽使用者：" + currentUser;
  $("accountIndicator").textContent = label;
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
  if (input.value !== normalized) {
    const pos = input.selectionStart;
    input.value = normalized;
    if (typeof pos === "number") input.setSelectionRange(normalized.length, normalized.length);
  }
  const result = validateAppPassword(normalized);
  const badge = $("passwordBadge");
  if (result.valid) badge.textContent = "有效 16 碼";
  else badge.textContent = "尚差 " + Math.max(0, 16 - result.normalizedLength) + " 碼";
}

function bytesToB64(bytes) {
  let text = "";
  const arr = new Uint8Array(bytes);
  for (const b of arr) text += String.fromCharCode(b);
  return btoa(text);
}

async function encryptPassword(plain) {
  if (!crypto.subtle) throw new Error("WEB_CRYPTO_UNAVAILABLE");
  if (!cryptoKey) {
    cryptoKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plain);
  const packed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, encoded));
  const tag = packed.slice(packed.length - 16);
  const ciphertext = packed.slice(0, packed.length - 16);
  return {
    ciphertext: bytesToB64(ciphertext),
    iv: bytesToB64(iv),
    auth_tag: bytesToB64(tag),
  };
}

function showTab(name) {
  for (const tab of document.querySelectorAll(".ms-tab")) {
    tab.setAttribute("aria-selected", tab.getAttribute("data-tab") === name ? "true" : "false");
  }
  $("panel-settings").hidden = name !== "settings";
  $("panel-tutorial").hidden = name !== "tutorial";
  $("panel-scan").hidden = name !== "scan";
}

function renderChips() {
  const box = $("categoryChips");
  box.replaceChildren();
  const counts = { all: mails.length, scam: 0, bank: 0, school: 0, ads: 0, general: 0 };
  for (const item of mails) counts[item.classification.category] += 1;
  for (const [key, label] of FILTERS) {
    const btn = el("button", label + "（" + counts[key] + "）", {
      type: "button",
      class: "ms-chip",
      "aria-pressed": filter === key ? "true" : "false",
    });
    btn.addEventListener("click", () => {
      filter = key;
      renderChips();
      renderMails();
    });
    box.appendChild(btn);
  }
}

function renderMails() {
  const list = $("mailList");
  list.replaceChildren();
  for (const item of mails) {
    if (filter !== "all" && item.classification.category !== filter) continue;
    const card = el("article", null, { class: "ms-card" });
    const check = el("input", null, { type: "checkbox", "aria-label": "選取信件" });
    check.checked = selected.has(item.id);
    check.addEventListener("change", () => {
      if (check.checked) selected.add(item.id);
      else selected.delete(item.id);
    });
    card.appendChild(check);
    card.appendChild(el("span", item.classification.category_label, { class: "ms-badge" }));
    card.appendChild(el("h3", item.subject || "（無主旨）"));
    card.appendChild(el("p", "寄件網域：" + (item.fromDomain || "")));
    card.appendChild(el("p", "風險分數：" + item.classification.risk_score + " / 100"));
    const meter = el("div", null, { class: "ms-meter" });
    const bar = el("span");
    bar.style.width = item.classification.risk_score + "%";
    meter.appendChild(bar);
    card.appendChild(meter);
    const reasons = el("ul");
    for (const reason of item.classification.reasons) reasons.appendChild(el("li", reason));
    if (!item.classification.reasons.length) reasons.appendChild(el("li", "沒有觸發風險規則"));
    card.appendChild(reasons);
    card.appendChild(el("p", "建議處理：" + item.classification.recommended_action));
    if (item.classification.ai_summary) card.appendChild(el("p", item.classification.ai_summary));
    if (item.trashed) card.appendChild(el("p", "已移至垃圾桶（可復原，未永久刪除）"));
    const report = el("button", "🚨 一鍵回報詐騙（匿名特徵）", { type: "button", class: "ms-btn" });
    report.addEventListener("click", () => {
      const signal = buildAnonymizedScamSignal(item.raw, item.classification);
      $("reportPreview").textContent = JSON.stringify(signal, null, 2);
    });
    card.appendChild(report);
    list.appendChild(card);
  }
}

async function addClassified(raw) {
  const classification = classifyEmail(raw);
  const summary = await summarizeWithFreeAi(raw, { classification, paid_fallback: false });
  classification.ai_summary = summary.ai_summary;
  classification.paid_fallback = false;
  const from = String(raw.from || "");
  const at = from.lastIndexOf("@");
  const fromDomain = at >= 0 ? from.slice(at + 1).replace(/[>\s].*$/, "") : "";
  mails.push({
    id: raw.id || ("mail-" + (mails.length + 1)),
    subject: raw.subject || "",
    fromDomain,
    raw,
    classification,
    trashed: false,
  });
}

function bind() {
  updateAccountIndicator();
  const saved = loadUserState();
  if (saved?.email) $("emailAddress").value = saved.email;
  if (saved?.provider) $("provider").value = saved.provider;

  for (const tab of document.querySelectorAll(".ms-tab")) {
    tab.addEventListener("click", () => showTab(tab.getAttribute("data-tab")));
  }
  for (const tab of document.querySelectorAll(".ms-subtab")) {
    tab.addEventListener("click", () => {
      const guide = tab.getAttribute("data-guide");
      for (const other of document.querySelectorAll(".ms-subtab")) {
        other.setAttribute("aria-selected", other === tab ? "true" : "false");
      }
      $("guide-gmail").hidden = guide !== "gmail";
      $("guide-outlook").hidden = guide !== "outlook";
    });
  }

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
    mails = [];
    selected.clear();
    for (const sample of DEMO_MAILS) await addClassified(sample);
    filter = "all";
    renderChips();
    renderMails();
  });

  $("customScan").addEventListener("click", async () => {
    const text = $("customMail").value;
    await addClassified({
      id: "custom-" + (mails.length + 1),
      from: "tester@example.com",
      subject: text.split("\n")[0] || "自訂測試信",
      body: text,
    });
    renderChips();
    renderMails();
  });

  $("step1Trash").addEventListener("click", () => {
    const result = guard.requestMoveToTrash([...selected]);
    if (!result.ok) {
      $("deleteStatus").textContent = "請先勾選要移至垃圾桶的信件。";
      $("confirmPanel").hidden = true;
      return;
    }
    pendingToken = result.confirmationToken;
    $("confirmPanel").hidden = false;
    $("confirmText").textContent = "已選取 " + result.selectedCount + " 封。僅移至垃圾桶，不會永久刪除。";
    $("deleteStatus").textContent = "第一步完成，請再確認。";
  });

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
    $("confirmPanel").hidden = true;
    $("deleteStatus").textContent = "已移至垃圾桶，可復原，沒有永久刪除。";
    renderMails();
  });

  refreshPasswordBadge();
  renderChips();
}

bind();
