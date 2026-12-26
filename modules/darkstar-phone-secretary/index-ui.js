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
