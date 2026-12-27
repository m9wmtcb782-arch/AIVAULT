// 📞 來自 AIVAULT 電話秘書的待回信件 — 信箱衛士 UI（createElement + textContent；絕不自動寄送）
import {
  loadPhoneSecretaryEmailQueue,
  getPhoneSecretaryCall,
  updatePhoneCallReplyStatus,
  buildDarkstarEmailReplyDraft,
  scrubSecrets,
} from "./phone-secretary-bridge.mjs";

const $ = (id) => document.getElementById(id);

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

const PREF_LABELS = { email: "希望暗星回覆信箱", phone: "電話回電", line: "LINE 聯繫", none: "不需回覆" };
const STATUS_LABELS = {
  pending_darkstar: "待暗星擬定回信",
  draft_ready: "暗星草稿已產生（待人工確認）",
  sent_confirmed: "已由本人確認處理",
  not_requested: "未要求信箱回覆",
};

let selectedId = null;
let highlightId = null;
let draftReady = false;

function requestedCallId() {
  try {
    const v = new URLSearchParams(location.search).get("phoneCallId");
    return v ? v : "";
  } catch {
    return "";
  }
}

function renderList() {
  const list = $("phoneRepliesList");
  clear(list);
  const q = loadPhoneSecretaryEmailQueue(undefined, { includeSent: $("phoneRepliesIncludeSent").checked });
  $("phoneRepliesCount").textContent = q.count ? "共 " + q.count + " 通待處理來電。" : "目前沒有需要暗星回信的電話秘書來電。可先在電話秘書管理中心載入「示範資料」預覽。";
  for (const c of q.items) {
    const li = el("li", null, { class: "phone-reply-item" + (c.id === highlightId ? " highlight" : "") });
    li.setAttribute("data-call-id", c.id);
    const title = el("strong", (c.callerName || "未提供姓名") + " · " + c.callerEmail);
    li.appendChild(title);
    const meta = el("span", c.taipeiTime + "（台北時間） · " + (STATUS_LABELS[c.emailReplyStatus] || c.emailReplyStatus), { class: "ms-muted" });
    li.appendChild(meta);
    if (c.isDemo) li.appendChild(el("span", "示範資料", { class: "badge demo" }));
    const btn = el("button", "查看建檔並擬定回信", { type: "button", class: "ms-btn" });
    btn.addEventListener("click", () => selectCall(c.id));
    li.appendChild(btn);
    list.appendChild(li);
  }
  if (highlightId && !q.items.some((c) => c.id === highlightId)) {
    const other = getPhoneSecretaryCall(highlightId);
    $("phoneRepliesCount").textContent += other
      ? " 指定的來電目前不在待回信清單中（狀態：" + (STATUS_LABELS[other.emailReplyStatus] || other.emailReplyStatus) + "）。"
      : " 找不到指定的來電（可能已刪除或在其他瀏覽器）。";
  }
}

function renderIntake(c) {
  const box = $("phoneReplyIntake");
  clear(box);
  const dl = document.createElement("dl");
  const rows = [
    ["稱呼／姓名", c.callerName],
    ["聯絡電話", c.callerPhone],
    ["聯絡信箱", c.callerEmail],
    ["留言內容", c.message],
    ["需求", c.needs],
    ["需要解決的事情", c.issueToResolve],
    ["來電時間", c.taipeiTime + "（台北時間）"],
    ["回覆偏好", PREF_LABELS[c.replyPreference] || c.replyPreference],
    ["信箱回覆狀態", STATUS_LABELS[c.emailReplyStatus] || c.emailReplyStatus],
  ];
  for (const [k, v] of rows) {
    dl.appendChild(el("dt", k));
    dl.appendChild(el("dd", v || "未提供"));
  }
  box.appendChild(dl);
  if (c.isDemo) box.appendChild(el("p", "示範資料", { class: "badge demo" }));
}

function setGate() {
  const confirmed = $("phoneReplyConfirmCheck").checked && draftReady;
  $("copyPhoneReplyDraft").disabled = !confirmed;
  $("markPhoneReplyHandled").disabled = !confirmed;
  const a = $("openPhoneReplyMailto");
  if (confirmed) {
    a.setAttribute("aria-disabled", "false");
    a.setAttribute("href", buildMailto());
  } else {
    a.setAttribute("aria-disabled", "true");
    a.removeAttribute("href");
  }
}

function buildMailto() {
  const to = $("phoneReplyTo").value.trim();
  const subject = scrubSecrets($("phoneReplySubject").value).replace(/[\r\n]+/g, " ");
  const body = scrubSecrets($("phoneReplyBody").value).replace(/\r?\n/g, "\r\n");
  return "mailto:" + encodeURIComponent(to).replace(/%40/g, "@") + "?subject=" + encodeURIComponent(subject) + "&body=" + encodeURIComponent(body);
}

function selectCall(id) {
  const c = getPhoneSecretaryCall(id);
  if (!c) return;
  selectedId = id;
  draftReady = false;
  $("phoneReplyDetail").hidden = false;
  $("phoneReplyDetailTitle").textContent = "來電建檔：" + (c.callerName || "未提供姓名");
  renderIntake(c);
  $("phoneReplyDraftBox").hidden = true;
  $("phoneReplyConfirmCheck").checked = false;
  $("phoneReplyActionStatus").textContent = "";
  setGate();
  $("phoneReplyDetail").scrollIntoView({ block: "start", behavior: "smooth" });
}

function generateDraft() {
  if (!selectedId) return;
  const c = getPhoneSecretaryCall(selectedId);
  if (!c) return;
  const d = buildDarkstarEmailReplyDraft(c);
  if (!d.ok) {
    $("phoneReplyActionStatus").textContent = "❌ " + (d.message || d.code);
    return;
  }
  $("phoneReplyTo").value = d.to;
  $("phoneReplySubject").value = d.subject;
  $("phoneReplyBody").value = d.body;
  $("phoneReplyDraftBox").hidden = false;
  draftReady = true;
  $("phoneReplyConfirmCheck").checked = false;
  if (c.emailReplyStatus !== "sent_confirmed") updatePhoneCallReplyStatus(selectedId, "draft_ready");
  renderList();
  renderIntake(getPhoneSecretaryCall(selectedId));
  $("phoneReplyActionStatus").textContent = "已產生草稿，請檢視並修改後勾選確認。" + (d.guardrailApplied ? "（來電內容含疑似承諾語句，已改以中性摘要呈現）" : "");
  setGate();
}

function openModal() {
  renderList();
  $("phoneRepliesModal").hidden = false;
  if (highlightId && getPhoneSecretaryCall(highlightId)) selectCall(highlightId);
}

function closeModal() {
  $("phoneRepliesModal").hidden = true;
}

function closeDrawer() {
  const drawer = $("navDrawer");
  const scrim = $("drawerScrim");
  if (drawer) drawer.classList.remove("open");
  if (scrim) scrim.hidden = true;
}

function bind() {
  $("openPhoneReplies").addEventListener("click", openModal);
  $("drawerPhoneReplies").addEventListener("click", () => {
    closeDrawer();
    openModal();
  });
  $("closePhoneReplies").addEventListener("click", closeModal);
  $("phoneRepliesIncludeSent").addEventListener("change", renderList);
  $("generatePhoneReplyDraft").addEventListener("click", generateDraft);
  $("phoneReplyConfirmCheck").addEventListener("change", setGate);
  for (const id of ["phoneReplySubject", "phoneReplyBody"]) {
    $(id).addEventListener("input", () => {
      $("phoneReplyConfirmCheck").checked = false;
      setGate();
    });
  }
  $("copyPhoneReplyDraft").addEventListener("click", async () => {
    if ($("copyPhoneReplyDraft").disabled) return;
    const text = "收件人：" + $("phoneReplyTo").value + "\n主旨：" + $("phoneReplySubject").value + "\n\n" + $("phoneReplyBody").value;
    try {
      await navigator.clipboard.writeText(text);
      $("phoneReplyActionStatus").textContent = "已複製草稿。請由您親自貼到信箱寄送（尚未寄出，NOT VERIFIED）。";
    } catch {
      $("phoneReplyActionStatus").textContent = "無法自動複製，請手動選取草稿內容複製。";
    }
  });
  $("openPhoneReplyMailto").addEventListener("click", (e) => {
    if ($("openPhoneReplyMailto").getAttribute("aria-disabled") === "true") {
      e.preventDefault();
      return;
    }
    $("phoneReplyActionStatus").textContent = "已開啟預設信箱草稿，是否寄出由您在信箱中親自決定（NOT VERIFIED）。";
  });
  $("markPhoneReplyHandled").addEventListener("click", () => {
    if ($("markPhoneReplyHandled").disabled || !selectedId) return;
    const r = updatePhoneCallReplyStatus(selectedId, "sent_confirmed");
    $("phoneReplyActionStatus").textContent = r.ok ? "✅ 已標記為已處理，電話秘書管理中心會同步顯示。" : "❌ 標記失敗（" + r.code + "）。";
    $("phoneReplyConfirmCheck").checked = false;
    setGate();
    renderList();
    const c = getPhoneSecretaryCall(selectedId);
    if (c) renderIntake(c);
  });
  globalThis.addEventListener("storage", (e) => {
    if (!$("phoneRepliesModal").hidden && (!e.key || e.key === "aivault_phone_secretary_logs_v1")) renderList();
  });
}

if ($("phoneRepliesModal") && $("openPhoneReplies")) {
  bind();
  highlightId = requestedCallId() || null;
  if (highlightId || location.hash === "#phone-secretary-replies") openModal();
}
