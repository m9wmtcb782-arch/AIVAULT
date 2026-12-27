// ✉️ 信箱衛士 — 💬 LINE 綁定與寄送 UI（不使用 HTML 字串注入；絕不自動寄送）
import {
  LINE_OFFICIAL_ACCOUNT_ID,
  createLineBindingStore,
  isValidLineUserId,
  buildLineSendPreview,
} from "./line-binding-store.mjs";

const $ = (id) => document.getElementById(id);
const ENDPOINT_KEY_PREFIX = "darkstar_mail_shield_line_endpoint_v1:";
const SHARED_SECRET_SESSION_KEY = "darkstar_mail_shield_line_shared_secret_session";
const DEFAULT_USER = "n_950143@hotmail.com";

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function currentUser() {
  const sel = $("previewUser");
  const v = sel && typeof sel.value === "string" ? sel.value.trim() : "";
  return v || DEFAULT_USER;
}

function safeSession() {
  try {
    return globalThis.sessionStorage || null;
  } catch {
    return null;
  }
}

function safeLocal() {
  try {
    return globalThis.localStorage || null;
  } catch {
    return null;
  }
}

export function isAllowedEndpoint(value) {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s) return false;
  let u;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === "https:") return true;
  return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
}

function endpointKey() {
  return ENDPOINT_KEY_PREFIX + currentUser().toLowerCase();
}

function readEndpoint() {
  const ls = safeLocal();
  const v = ls ? ls.getItem(endpointKey()) || "" : "";
  return isAllowedEndpoint(v) ? v.trim().replace(/\/+$/, "") : "";
}

let store = null;
let editingId = null;
let sourceType = "custom";

function getStore() {
  store = createLineBindingStore(currentUser());
  return store;
}

function refreshBackendStatus() {
  const endpoint = readEndpoint();
  $("lineBackendStatus").textContent = endpoint
    ? "已設定後端 Endpoint，尚未驗證連線（NOT VERIFIED）"
    : "NOT VERIFIED（本機模擬預覽模式）";
}

function openModal() {
  getStore();
  editingId = null;
  resetForm();
  $("lineBindingUser").textContent = "目前使用者：" + currentUser() + "（LINE 綁定僅儲存在此瀏覽器，帳號之間彼此隔離）";
  $("lineEndpointInput").value = readEndpoint();
  const ss = safeSession();
  $("lineSharedSecretInput").value = ss ? ss.getItem(SHARED_SECRET_SESSION_KEY) || "" : "";
  refreshBackendStatus();
  renderBindings();
  $("lineConfirmCheck").checked = false;
  $("lineSendResult").textContent = "";
  updatePreview();
  $("lineBindingModal").hidden = false;
}

function closeModal() {
  $("lineBindingModal").hidden = true;
}

function resetForm() {
  $("lineBindingForm").reset();
  editingId = null;
  $("lineBindingFormTitle").textContent = "新增綁定";
  $("saveLineBinding").textContent = "新增綁定";
  $("cancelLineBindingEdit").hidden = true;
  $("lineBindUserIdFeedback").textContent = "";
}

function updateIdFeedback() {
  const v = $("lineBindUserId").value.trim();
  const fb = $("lineBindUserIdFeedback");
  if (!v) fb.textContent = "";
  else if (isValidLineUserId(v)) fb.textContent = "✅ 格式正確";
  else fb.textContent = "❌ 格式不正確：應為 U 開頭 + 32 個十六進位字元（0-9、a-f），目前 " + v.length + " 碼";
}

function renderBindings() {
  const list = $("lineBindingList");
  clear(list);
  const items = getStore().listBindings($("lineBindingSearch").value);
  if (!items.length) list.appendChild(el("li", "目前沒有 LINE 綁定。", { class: "ms-muted" }));
  for (const b of items) {
    const li = el("li", null, { class: "line-binding-item" });
    li.appendChild(el("strong", b.displayName + (b.email ? "（" + b.email + "）" : "")));
    li.appendChild(el("span", "LINE：" + b.lineUserId.slice(0, 5) + "…" + b.lineUserId.slice(-4) + " · 綁定時間 " + b.boundAtTaipei + "（台北時間）", { class: "ms-muted" }));
    if (b.note) li.appendChild(el("span", "備註：" + b.note, { class: "ms-muted" }));
    const actions = el("div", null, { class: "ms-row" });
    const edit = el("button", "編輯", { type: "button", class: "ms-btn" });
    edit.addEventListener("click", () => {
      editingId = b.id;
      $("lineBindName").value = b.displayName;
      $("lineBindEmail").value = b.email;
      $("lineBindUserId").value = b.lineUserId;
      $("lineBindNote").value = b.note;
      $("lineBindingFormTitle").textContent = "編輯綁定";
      $("saveLineBinding").textContent = "儲存修改";
      $("cancelLineBindingEdit").hidden = false;
      updateIdFeedback();
    });
    const del = el("button", "刪除", { type: "button", class: "ms-btn" });
    del.addEventListener("click", () => {
      if (!globalThis.confirm("確定要刪除「" + b.displayName + "」的 LINE 綁定嗎？")) return;
      getStore().deleteBinding(b.id);
      if (editingId === b.id) resetForm();
      renderBindings();
      $("lineBindingStatus").textContent = "已刪除綁定。";
    });
    actions.appendChild(edit);
    actions.appendChild(del);
    li.appendChild(actions);
    list.appendChild(li);
  }
  renderRecipientOptions();
}

function renderRecipientOptions() {
  const sel = $("lineSendRecipient");
  const prev = sel.value;
  clear(sel);
  const items = getStore().listBindings();
  sel.appendChild(el("option", items.length ? "請選擇收件 LINE 用戶" : "尚無綁定，請先新增", { value: "" }));
  for (const b of items) sel.appendChild(el("option", b.displayName + "（" + b.lineUserId.slice(0, 5) + "…" + b.lineUserId.slice(-4) + "）", { value: b.id }));
  if (items.some((b) => b.id === prev)) sel.value = prev;
}

function currentEmailSummary() {
  const view = $("readingView");
  if (!view || view.hidden) return null;
  const subject = ($("readSubject") && $("readSubject").textContent.trim()) || "";
  const header = ($("readHeader") && $("readHeader").textContent.trim()) || "";
  const body = ($("readBody") && $("readBody").textContent.trim()) || "";
  if (!subject && !body) return null;
  return { subject, from: header.slice(0, 200), summary: body.slice(0, 600) };
}

function currentPreview() {
  const binding = getStore().getBinding($("lineSendRecipient").value);
  const summary = sourceType === "email_summary" ? currentEmailSummary() : null;
  return {
    binding,
    preview: buildLineSendPreview({ binding, sourceType, emailSummary: summary, customText: $("lineCustomText").value }),
    summary,
  };
}

function updatePreview() {
  const { binding, preview, summary } = currentPreview();
  $("lineSourceEmail").setAttribute("aria-pressed", sourceType === "email_summary" ? "true" : "false");
  $("lineSourceCustom").setAttribute("aria-pressed", sourceType === "custom" ? "true" : "false");
  $("lineCustomText").disabled = sourceType === "email_summary";
  const hint = $("lineSourceHint");
  if (sourceType === "email_summary") {
    hint.textContent = summary ? "已帶入目前開啟的信件摘要。" : "目前沒有開啟中的信件：請先在收件匣點開一封信，再回到這裡帶入摘要。";
  } else {
    hint.textContent = "請在下方輸入要寄送的訊息。";
  }
  const box = $("lineSendPreview");
  if (!binding) box.textContent = "（尚未選擇收件 LINE 用戶）";
  else if (!preview.text) box.textContent = "收件人：" + binding.displayName + "\n（訊息內容為空）";
  else box.textContent = "收件人：" + binding.displayName + "（" + preview.recipientLineUserIdMasked + "）\n\n" + preview.text;
  const ready = Boolean(binding && preview.text && $("lineConfirmCheck").checked);
  $("lineConfirmSend").disabled = !ready;
}

function downloadJson(filename, text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function confirmSend() {
  const { binding, preview } = currentPreview();
  if (!binding || !preview.text || !$("lineConfirmCheck").checked) return;
  const result = $("lineSendResult");
  const endpoint = readEndpoint();
  if (!endpoint) {
    result.textContent =
      "NOT VERIFIED（本機模擬預覽模式）：尚未設定後端 Endpoint，沒有寄出任何真實 LINE 訊息。預覽收件人：" +
      binding.displayName + "（" + preview.recipientLineUserIdMasked + "），訊息 " + preview.length + " 字。";
    $("lineConfirmCheck").checked = false;
    updatePreview();
    return;
  }
  result.textContent = "正在送出…";
  const headers = { "Content-Type": "application/json" };
  const ss = safeSession();
  const shared = $("lineSharedSecretInput").value.trim() || (ss ? ss.getItem(SHARED_SECRET_SESSION_KEY) || "" : "");
  if (shared) headers["X-Phone-Secretary-Secret"] = shared;
  try {
    const res = await fetch(endpoint + "/send-line-user", {
      method: "POST",
      headers,
      body: JSON.stringify({ lineUserId: binding.lineUserId, message: preview.text, manualConfirmed: true }),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.ok && data && data.sent) {
      result.textContent = "後端回報已送出（HTTP " + res.status + "）。本月共用額度已用 " + data.count + " / " + data.cap + " 則。實際送達仍需收件人確認（NOT VERIFIED）。";
    } else if (res.status === 429) {
      result.textContent = "免費推播額度保護已觸發（HTTP 429），未寄送。paid_fallback: false。";
    } else {
      result.textContent = "寄送失敗（HTTP " + res.status + (data && data.code ? "，" + data.code : "") + "）。NOT VERIFIED。";
    }
  } catch {
    result.textContent = "無法連線到後端 Endpoint（可能尚未部署或被 CORS 阻擋），未確認寄出。NOT VERIFIED。";
  }
  $("lineConfirmCheck").checked = false;
  updatePreview();
}

function bindEvents() {
  $("openLineBinding").addEventListener("click", openModal);
  $("drawerLineBinding").addEventListener("click", () => {
    const scrim = $("drawerScrim");
    const drawer = $("navDrawer");
    if (drawer) drawer.classList.remove("open");
    if (scrim) scrim.hidden = true;
    openModal();
  });
  $("closeLineBinding").addEventListener("click", closeModal);
  $("lineBindUserId").addEventListener("input", updateIdFeedback);
  $("lineBindingSearch").addEventListener("input", renderBindings);
  $("cancelLineBindingEdit").addEventListener("click", resetForm);
  $("lineBindingForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const payload = {
      displayName: $("lineBindName").value,
      email: $("lineBindEmail").value,
      lineUserId: $("lineBindUserId").value,
      note: $("lineBindNote").value,
    };
    const r = editingId ? getStore().updateBinding(editingId, payload) : getStore().addBinding(payload);
    if (!r.ok) {
      $("lineBindingStatus").textContent = "❌ " + (r.message || r.code);
      return;
    }
    $("lineBindingStatus").textContent = editingId ? "✅ 已儲存修改。" : "✅ 已新增綁定。";
    resetForm();
    renderBindings();
    updatePreview();
  });
  $("exportLineBindings").addEventListener("click", () => {
    downloadJson("mail-shield-line-bindings-backup.json", getStore().exportBindingsJson());
    $("lineBindingTransferStatus").textContent = "已匯出 LINE 綁定備份。";
  });
  $("importLineBindings").addEventListener("click", () => $("lineBindingImportInput").click());
  $("lineBindingImportInput").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    try {
      const r = getStore().importBindingsJson(await file.text(), { merge: true });
      $("lineBindingTransferStatus").textContent = r.ok ? "✅ 已匯入 " + r.imported + " 筆綁定。" : "❌ 匯入失敗：" + (r.message || r.code);
    } catch {
      $("lineBindingTransferStatus").textContent = "❌ 匯入失敗：無法讀取檔案。";
    }
    renderBindings();
    updatePreview();
  });
  $("lineSendRecipient").addEventListener("change", () => {
    $("lineConfirmCheck").checked = false;
    updatePreview();
  });
  $("lineSourceEmail").addEventListener("click", () => {
    sourceType = "email_summary";
    $("lineConfirmCheck").checked = false;
    updatePreview();
  });
  $("lineSourceCustom").addEventListener("click", () => {
    sourceType = "custom";
    $("lineConfirmCheck").checked = false;
    updatePreview();
  });
  $("lineCustomText").addEventListener("input", () => {
    $("lineConfirmCheck").checked = false;
    updatePreview();
  });
  $("lineConfirmCheck").addEventListener("change", updatePreview);
  $("lineConfirmSend").addEventListener("click", () => {
    confirmSend().catch(() => {});
  });
  $("saveLineEndpoint").addEventListener("click", () => {
    const endpoint = $("lineEndpointInput").value.trim();
    if (endpoint && !isAllowedEndpoint(endpoint)) {
      $("lineEndpointStatus").textContent = "❌ Endpoint 格式不正確：只接受 https:// 或 http://localhost / http://127.0.0.1。";
      return;
    }
    const ls = safeLocal();
    if (ls) {
      if (endpoint) ls.setItem(endpointKey(), endpoint);
      else ls.removeItem(endpointKey());
    }
    const ss = safeSession();
    const shared = $("lineSharedSecretInput").value.trim();
    if (ss) {
      if (shared) ss.setItem(SHARED_SECRET_SESSION_KEY, shared);
      else ss.removeItem(SHARED_SECRET_SESSION_KEY);
    }
    refreshBackendStatus();
    $("lineEndpointStatus").textContent = endpoint ? "已儲存 Endpoint（尚未驗證連線，NOT VERIFIED）。" : "已清除 Endpoint。";
  });
  $("clearLineEndpoint").addEventListener("click", () => {
    const ls = safeLocal();
    if (ls) ls.removeItem(endpointKey());
    const ss = safeSession();
    if (ss) ss.removeItem(SHARED_SECRET_SESSION_KEY);
    $("lineEndpointInput").value = "";
    $("lineSharedSecretInput").value = "";
    refreshBackendStatus();
    $("lineEndpointStatus").textContent = "已清除後端設定。";
  });
  const previewUser = $("previewUser");
  if (previewUser) {
    previewUser.addEventListener("change", () => {
      store = null;
      if (!$("lineBindingModal").hidden) openModal();
    });
  }
}

if ($("lineBindingModal") && $("openLineBinding")) {
  $("lineOaId").textContent = LINE_OFFICIAL_ACCOUNT_ID;
  bindEvents();
}
