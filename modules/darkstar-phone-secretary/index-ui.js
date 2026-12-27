import { getCloudIntakeEndpoint, setCloudIntakeEndpoint, CLOUD_SYNC_LOCAL_ONLY_MESSAGE, DEFAULT_BASE1_RELAY_ENDPOINT } from "./cloud-intake-client.mjs";
// 管理中心 UI（不使用 HTML 字串注入，全部 createElement + textContent）
import { CATEGORY_LABELS_ZH, formatDuration } from "./secretary-core.mjs";
import { createCallLogStore } from "./call-log-store.mjs";
import { buildLineNotifyPayload } from "./line-notify-payload.mjs";

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) if (c) node.appendChild(c);
  return node;
}

function clear(node) {
  while (node.firstChild) node.removeChild(node.firstChild);
}

const store = createCallLogStore();
const FILTERS = [
  { id: "all", label: "全部", filter: {} },
  { id: "callback", label: "緊急與需回電", filter: { urgentOrCallback: true } },
  { id: "cooperation", label: "合作", filter: { category: "cooperation" } },
  { id: "work", label: "工作", filter: { category: "work" } },
  { id: "personal", label: "個人", filter: { category: "personal" } },
  { id: "spam_sales", label: "推銷詐騙", filter: { category: "spam_sales" } },
  { id: "pending", label: "待處理", filter: { status: "pending" } },
  { id: "handled", label: "已處理", filter: { status: "handled" } },
];
let activeFilter = "all";
let selectedId = null;

const callerUrl = new URL("./caller.html", location.href).href;
$("callerLink").textContent = callerUrl;

function fallbackCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "0";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  try {
    ta.setSelectionRange(0, text.length);
  } catch {
    // 忽略
  }
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

async function copyLink() {
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(callerUrl);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) ok = fallbackCopy(callerUrl);
  $("copyNote").textContent = ok ? "已複製來電連結。" : "無法自動複製，請長按上方連結手動複製。";
}

function categoryBadgeClass(c) {
  if (c.category === "urgent") return "badge urgent";
  if (c.category === "cooperation") return "badge coop";
  return "badge";
}

function renderPills() {
  const box = $("filterPills");
  clear(box);
  for (const f of FILTERS) {
    const b = el("button", { type: "button", class: "pill" + (f.id === activeFilter ? " active" : ""), text: f.label, "data-filter": f.id });
    b.addEventListener("click", () => {
      activeFilter = f.id;
      renderPills();
      renderList();
    });
    box.appendChild(b);
  }
}

function currentCalls() {
  const f = FILTERS.find((x) => x.id === activeFilter) || FILTERS[0];
  return store.listCalls({ ...f.filter, query: $("searchInput").value });
}

function renderList() {
  const list = $("callList");
  clear(list);
  const calls = currentCalls();
  const all = store.listCalls();
  const demoCount = all.filter((c) => c.isDemo).length;
  $("listNote").textContent =
    "共 " + all.length + " 筆留言，目前顯示 " + calls.length + " 筆" + (demoCount ? "（其中 " + demoCount + " 筆為示範資料）" : "") + "。";
  if (!calls.length) {
    list.appendChild(el("p", { class: "muted", text: "目前沒有符合條件的來電留言。" }));
    return;
  }
  for (const c of calls) {
    const head = el("div", { class: "row" }, [
      el("span", { class: "small muted", text: c.taipeiTime }),
      el("strong", { text: c.callerName }),
    ]);
    const badges = el("div", {}, [
      el("span", { class: categoryBadgeClass(c), text: c.categoryLabelZh || CATEGORY_LABELS_ZH[c.category] || c.category }),
      el("span", { class: "badge", text: "時長 " + formatDuration(c.durationSec) }),
      el("span", { class: "badge " + (c.status === "handled" ? "ok" : "warn"), text: c.status === "handled" ? "已處理" : "待處理" }),
    ]);
    if (c.needsImmediateCallback) badges.appendChild(el("span", { class: "badge callback", text: "需回電" }));
    if (c.isDemo) badges.appendChild(el("span", { class: "badge demo", text: "示範資料" }));
    const btn = el("button", { type: "button", class: "call-item" + (c.id === selectedId ? " active" : "") }, [
      head,
      badges,
      el("div", { class: "small", text: "目的：" + c.fields.purpose }),
    ]);
    btn.addEventListener("click", () => {
      selectedId = c.id;
      renderList();
      renderDetail();
    });
    list.appendChild(btn);
  }
}

function dl(rows) {
  const d = el("dl");
  for (const [k, v] of rows) {
    d.appendChild(el("dt", { text: k }));
    d.appendChild(el("dd", { text: v == null || v === "" ? "未提供" : String(v) }));
  }
  return d;
}

function renderDetail() {
  const card = $("detailCard");
  const c = selectedId ? store.getCall(selectedId) : null;
  if (!c) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const body = $("detailBody");
  clear(body);
  const badges = el("div", {}, [
    el("span", { class: categoryBadgeClass(c), text: c.categoryLabelZh || CATEGORY_LABELS_ZH[c.category] }),
  ]);
  if (c.needsImmediateCallback) badges.appendChild(el("span", { class: "badge callback", text: "需立即回電" }));
  if (c.isDemo) badges.appendChild(el("span", { class: "badge demo", text: "示範資料" }));
  badges.appendChild(el("span", { class: "badge", text: c.mode === "gemini_live" ? "Gemini Live" : "文字測試模式" }));
  body.appendChild(badges);
  body.appendChild(
    dl([
      ["來電時間", c.taipeiTime + "（台北時間）"],
      ["來電者", c.callerName],
      ["聯絡方式", c.contactInfo],
      ["通話時長", formatDuration(c.durationSec)],
      ["狀態", c.status === "handled" ? "已處理" : "待處理"],
    ]),
  );

  $("audioNote").textContent = c.isDemo
    ? "示範資料：沒有真實錄音。"
    : c.recordingNote || "錄音檔不會跨頁面重新整理保存；若本次為文字測試模式或麥克風不可用，則沒有錄音。";

  const feed = $("detailTranscript");
  clear(feed);
  if (!c.transcript.length) feed.appendChild(el("p", { class: "muted small", text: "沒有逐字稿。" }));
  for (const t of c.transcript) {
    feed.appendChild(
      el("div", { class: "msg " + (t.speaker === "assistant" ? "assistant" : "caller") }, [
        el("div", { class: "meta", text: (t.speaker === "assistant" ? "暗星" : "來電者") + (t.taipei ? " · " + t.taipei : "") }),
        el("div", { text: t.text }),
      ]),
    );
  }

  const analysis = $("detailAnalysis");
  clear(analysis);
  analysis.appendChild(
    dl([
      ["姓名", c.fields.callerName],
      ["聯絡方式", c.fields.contactInfo],
      ["目的", c.fields.purpose],
      ["細節", c.fields.details],
      ["期限", c.fields.deadline],
      ["需先準備", c.fields.prepNeeded],
      ["緊急度", String(c.urgencyScore)],
      ["暗星判斷", c.darkstarAssessment],
    ]),
  );
  if (c.reasons.length) analysis.appendChild(el("p", { class: "muted small", text: "判斷理由：" + c.reasons.join("；") }));

  renderIntakeCard(c);
  $("toggleHandledBtn").textContent = c.status === "handled" ? "改回待處理" : "標記已處理";

  const managementUrl = new URL("./index.html", location.href).href;
  const line = buildLineNotifyPayload(c, { managementUrl });
  $("lineNotice").textContent = line.notice;
  $("linePreview").textContent = JSON.stringify(line.payload, null, 2);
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

$("copyLinkBtn").addEventListener("click", () => {
  copyLink().catch(() => {
    $("copyNote").textContent = "無法自動複製，請長按上方連結手動複製。";
  });
});
$("searchInput").addEventListener("input", renderList);
$("loadDemoBtn").addEventListener("click", () => {
  store.loadDemoCalls();
  renderList();
});
$("clearDemoBtn").addEventListener("click", () => {
  const r = store.clearDemoCalls();
  if (selectedId && !store.getCall(selectedId)) selectedId = null;
  renderList();
  renderDetail();
  $("listNote").textContent = "已清除 " + r.removed + " 筆示範資料。" + $("listNote").textContent;
});
$("toggleHandledBtn").addEventListener("click", () => {
  const c = selectedId ? store.getCall(selectedId) : null;
  if (!c) return;
  store.markHandled(c.id, c.status !== "handled");
  renderList();
  renderDetail();
});
$("deleteBtn").addEventListener("click", () => {
  if (!selectedId) return;
  if (!globalThis.confirm("確定要刪除這筆來電留言嗎？")) return;
  store.deleteCall(selectedId);
  selectedId = null;
  renderList();
  renderDetail();
});
$("exportBtn").addEventListener("click", () => {
  downloadJson("darkstar-phone-secretary-backup.json", store.exportCallsJson());
  $("backupNote").textContent = "已匯出 JSON 備份。";
});
$("importFile").addEventListener("change", async (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  try {
    const text = await file.text();
    const r = store.importCallsJson(text, { merge: true });
    $("backupNote").textContent = r.ok ? "已匯入 " + r.imported + " 筆留言（合併）。" : "匯入失敗：" + r.message;
  } catch {
    $("backupNote").textContent = "匯入失敗：無法讀取檔案。";
  }
  e.target.value = "";
  renderList();
  renderDetail();
});

renderPills();
renderList();

// ---------- LINE @799exfwh 推播設定面板（階段 1B） ----------
// 前端只保存自架 Endpoint URL（localStorage，非機密）；選填共用驗證碼只存 sessionStorage。
// 前端絕不保存 LINE Channel Access Token / Channel Secret。
const LINE_ENDPOINT_KEY = "aivault_phone_secretary_line_endpoint_v1";
const LINE_SHARED_SECRET_SESSION_KEY = "aivault_phone_secretary_line_shared_secret_session";

function safeSession() {
  try {
    const ss = globalThis.sessionStorage;
    if (ss && typeof ss.getItem === "function") return ss;
  } catch {
    // 忽略
  }
  return null;
}

function safeLocal() {
  try {
    const ls = globalThis.localStorage;
    if (ls && typeof ls.getItem === "function") return ls;
  } catch {
    // 忽略
  }
  return null;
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
  if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return true;
  return false;
}

function readEndpoint() {
  const ls = safeLocal();
  const v = ls ? ls.getItem(LINE_ENDPOINT_KEY) || "" : "";
  return isAllowedEndpoint(v) ? v.trim() : "";
}

function refreshLineStatus() {
  const endpoint = readEndpoint();
  const badge = $("lineBackendStatus");
  if (!endpoint) {
    badge.textContent = "尚未部署後端（NOT VERIFIED）";
    badge.className = "badge warn";
  } else {
    badge.textContent = "已設定 Endpoint，尚未驗證連線（NOT VERIFIED）";
    badge.className = "badge warn";
  }
}

function initLinePanel() {
  $("lineEndpointInput").value = readEndpoint();
  const ss = safeSession();
  if (ss) $("lineSharedSecretInput").value = ss.getItem(LINE_SHARED_SECRET_SESSION_KEY) || "";
  refreshLineStatus();
}

$("saveLineSettingsBtn").addEventListener("click", () => {
  const endpoint = $("lineEndpointInput").value.trim();
  const ls = safeLocal();
  if (endpoint && !isAllowedEndpoint(endpoint)) {
    $("linePushNote").textContent = "Endpoint 格式不正確：只接受 https:// 或 http://localhost / http://127.0.0.1。";
    return;
  }
  if (ls) {
    if (endpoint) ls.setItem(LINE_ENDPOINT_KEY, endpoint);
    else ls.removeItem(LINE_ENDPOINT_KEY);
  }
  const ss = safeSession();
  const shared = $("lineSharedSecretInput").value.trim();
  if (ss) {
    if (shared) ss.setItem(LINE_SHARED_SECRET_SESSION_KEY, shared);
    else ss.removeItem(LINE_SHARED_SECRET_SESSION_KEY);
  }
  refreshLineStatus();
  $("linePushNote").textContent = endpoint ? "已儲存 Endpoint（尚未驗證連線，NOT VERIFIED）。" : "已清除 Endpoint。";
});

$("clearLineSettingsBtn").addEventListener("click", () => {
  const ls = safeLocal();
  if (ls) ls.removeItem(LINE_ENDPOINT_KEY);
  const ss = safeSession();
  if (ss) ss.removeItem(LINE_SHARED_SECRET_SESSION_KEY);
  $("lineEndpointInput").value = "";
  $("lineSharedSecretInput").value = "";
  refreshLineStatus();
  $("linePushNote").textContent = "已清除推播設定。";
});

function buildTestPushPayload() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Taipei",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t) => (parts.find((p) => p.type === t) || {}).value || "";
  return {
    callerName: "測試推播",
    contactInfo: "未提供",
    taipeiTimestamp: get("year") + "/" + get("month") + "/" + get("day") + " " + get("hour") + ":" + get("minute"),
    durationSeconds: 0,
    category: "work",
    categoryLabelZh: "工作",
    needsImmediateCallback: false,
    summary: "這是一則由管理中心送出的測試推播（示範資料）。",
    darkstarAssessment: "測試推播：確認 LINE 通知格式與後端設定。",
    managementUrl: new URL("./index.html", location.href).href,
    isDemo: true,
    testPush: true,
  };
}

$("testPushBtn").addEventListener("click", async () => {
  const typed = $("lineEndpointInput").value.trim();
  const endpoint = typed || readEndpoint();
  const note = $("linePushNote");
  if (!endpoint) {
    note.textContent = "尚未設定後端 Endpoint（NOT VERIFIED），未送出任何請求。";
    return;
  }
  if (!isAllowedEndpoint(endpoint)) {
    note.textContent = "Endpoint 格式不正確：只接受 https:// 或 http://localhost / http://127.0.0.1，未送出任何請求。";
    return;
  }
  note.textContent = "正在送出測試推播…";
  const headers = { "Content-Type": "application/json" };
  const ss = safeSession();
  const shared = ($("lineSharedSecretInput").value.trim() || (ss ? ss.getItem(LINE_SHARED_SECRET_SESSION_KEY) || "" : ""));
  if (shared) headers["X-Phone-Secretary-Secret"] = shared;
  try {
    const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(buildTestPushPayload()) });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (res.ok && data && data.pushed) {
      note.textContent = "測試推播已送出（HTTP " + res.status + "）。本月已用 " + data.count + " / " + data.cap + " 則。實際送達仍需本人在 LINE 確認（NOT VERIFIED）。";
    } else if (res.ok && data && data.skipped) {
      note.textContent = "後端略過此推播（" + (data.reason || "skipped") + "）。";
    } else if (res.status === 429) {
      note.textContent = "免費推播額度保護已觸發（HTTP 429），未送出。paid_fallback: false。";
    } else {
      note.textContent = "測試推播失敗（HTTP " + res.status + (data && data.code ? "，" + data.code : "") + "）。NOT VERIFIED。";
    }
  } catch {
    note.textContent = "無法連線到後端 Endpoint（可能尚未部署或被 CORS 阻擋）。NOT VERIFIED。";
  }
});

// ---------- 圖文選單教學 ----------
const manageUrl = new URL("./index.html", location.href).href;
$("guideCallerLink").textContent = callerUrl;
$("guideManageLink").textContent = manageUrl;

async function copyWithNote(text, label) {
  let ok = false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok) ok = fallbackCopy(text);
  $("guideCopyNote").textContent = ok ? "已複製" + label + "。" : "無法自動複製，請長按上方連結手動複製。";
}

$("copyGuideCallerBtn").addEventListener("click", () => {
  copyWithNote(callerUrl, "來電頁連結").catch(() => {});
});
$("copyGuideManageBtn").addEventListener("click", () => {
  copyWithNote(manageUrl, "管理中心連結").catch(() => {});
});

initLinePanel();

// ---------- 簡易來電建檔 ----------
function renderIntakeCard(c) {
  const body = $("intakeDetailBody");
  const bridge = $("intakeMailBridge");
  if (!body || !bridge) return;
  clear(body);
  clear(bridge);
  const prefLabels = { email: "希望暗星回覆信箱", phone: "電話回電", line: "LINE 聯繫", none: "不需回覆" };
  const statusLabels = {
    pending_darkstar: "待暗星擬定回信",
    draft_ready: "暗星草稿已產生（待人工確認）",
    sent_confirmed: "已由本人確認處理",
    not_requested: "未要求信箱回覆",
  };
  body.appendChild(
    dl([
      ["稱呼／姓名", c.callerName],
      ["聯絡電話", c.callerPhone],
      ["聯絡信箱", c.callerEmail],
      ["留言內容", c.message],
      ["需求", c.needs],
      ["需要解決的事情", c.issueToResolve],
      ["回覆偏好", prefLabels[c.replyPreference] || c.replyPreference],
      ["信箱回覆狀態", statusLabels[c.emailReplyStatus] || c.emailReplyStatus],
    ]),
  );
  const emailOk = typeof c.callerEmail === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.callerEmail);
  if (emailOk && (c.replyPreference === "email" || c.emailReplyStatus !== "not_requested")) {
    const a = el("a", {
      class: "btn primary",
      href: "../darkstar-mail-shield/mail-shield-page.html?phoneCallId=" + encodeURIComponent(c.id) + "#phone-secretary-replies",
      text: "✉️ 交由暗星擬定回信（開啟信箱衛士）",
    });
    a.style.display = "inline-flex";
    bridge.appendChild(a);
    bridge.appendChild(el("p", { class: "muted small", text: "暗星只會產生回信草稿；寄送須由本人人工確認並親自處理（NOT VERIFIED：尚未自動寄信）。" }));
  }
}

// ---------- 跨裝置雲端同步（選用） ----------
function refreshCloudSyncPanel() {
  const status = $("cloudSyncStatus");
  if (!status) return;
  const endpoint = getCloudIntakeEndpoint();
  status.textContent = endpoint ? "已設定雲端 Endpoint，尚未驗證連線（NOT VERIFIED）" : CLOUD_SYNC_LOCAL_ONLY_MESSAGE;
  const input = $("cloudEndpointInput");
  if (input && !input.value) input.value = endpoint;
}

if ($("cloudSyncPanel")) {
  $("saveCloudEndpointBtn").addEventListener("click", () => {
    const r = setCloudIntakeEndpoint($("cloudEndpointInput").value);
    $("cloudEndpointNote").textContent = r.ok ? (r.cleared ? "已清除雲端 Endpoint。" : "已儲存雲端 Endpoint（尚未驗證連線，NOT VERIFIED）。") : "❌ " + (r.message || r.code);
    refreshCloudSyncPanel();
  });
  const presetBtn = $("applyBase1RelayBtn");
  if (presetBtn) {
    presetBtn.addEventListener("click", () => {
      $("cloudEndpointInput").value = DEFAULT_BASE1_RELAY_ENDPOINT;
      const r = setCloudIntakeEndpoint(DEFAULT_BASE1_RELAY_ENDPOINT);
      $("cloudEndpointNote").textContent = r.ok ? "已套用預設端點（尚未實機驗證連線，NOT VERIFIED）" : "❌ " + (r.message || r.code);
      refreshCloudSyncPanel();
    });
  }
  $("clearCloudEndpointBtn").addEventListener("click", () => {
    setCloudIntakeEndpoint("");
    $("cloudEndpointInput").value = "";
    $("cloudEndpointNote").textContent = "已清除雲端 Endpoint。";
    refreshCloudSyncPanel();
  });
  refreshCloudSyncPanel();
}
