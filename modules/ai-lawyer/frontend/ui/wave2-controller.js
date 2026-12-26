import { buildExportAppendix, appendixHtml } from "../contracts/wave5-contracts.js";
/**
 * AIVAULT AI Lawyer — Wave 2 wiring (Bot 04): adversarial viewer, citation drawer,
 * case timeline, evidence ledger, document preview/export, media permission fallbacks.
 */
import { CitationDrawer, citationChipHtml, esc } from "./citation-drawer.js";
import { AdversarialViewer, structuralDebateFixture, extractDebate } from "./adversarial-viewer.js";
import {
  DOCUMENT_TYPES, TIMELINE_STATUSES, sortTimeline, makeTimelineEvent, evidenceLedgerRows,
  buildStructuralDocument, extractBackendDocument, exportText, printHtml, downloadText, mandatoryNotices,
} from "./case-workbench.js";
import { describeMediaError } from "../utils/media-permission.js";
import { EVIDENCE_TIER_LABELS, modelExecutionStateFromResponse } from "../contracts/legal-contracts.js";
import { describeLegalApiFailure } from "../api/legal-api-client.js";
import { citationFor } from "../document/document-ocr-controller.js";

const $ = (id) => document.getElementById(id);
const TL_KEY = "aivault.ai-lawyer.timeline.v1";

export function initWave2({ api, docs, voice, getModelState, setModelState }) {
  let jurisdictionGetter = () => "TW";
  const drawer = new CitationDrawer();
  drawer.mount();

  /* ---------------- media permission fallbacks ---------------- */
  function showMediaNotice(device, err) {
    const env = { secureContext: globalThis.isSecureContext !== false, supported: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) };
    const info = describeMediaError(device, err, env);
    const el = $(device === "camera" ? "ailCameraNotice" : "ailMicNotice");
    if (el) {
      el.hidden = false;
      el.dataset.kind = info.kind;
      el.innerHTML = "<strong>" + (device === "camera" ? "相機" : "麥克風") + "無法使用（" + esc(info.kind) + "）</strong><p>" + esc(info.message) + "</p>"
        + '<button type="button" class="ail-btn" data-media-fallback="' + esc(info.fallback) + '">' + (device === "camera" ? "改用拍照上傳／選擇檔案" : "改用文字輸入") + "</button>";
    }
    if (device === "camera") {
      const box = $("ailCameraBox");
      if (box) box.hidden = true;
    }
    return info;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-media-fallback]");
    if (!b) return;
    if (b.getAttribute("data-media-fallback") === "text-input") { const t = $("ailTextInput"); if (t) { t.focus(); t.scrollIntoView({ block: "center" }); } }
    else { const f = $("ailCaptureInput"); if (f) f.click(); }
  });
  if (voice && voice.on) {
    voice.on((e) => {
      if (e.type === "mic-error") {
        const m = String(e.message || "").replace(/^無法取得麥克風：/, "");
        showMediaNotice("mic", m);
      }
      if (e.type === "recognition-error" && /not-allowed|service-not-allowed|audio-capture/.test(String(e.code))) showMediaNotice("mic", String(e.code));
    });
  }
  if (docs && docs.on) {
    docs.on((e) => { if (e.type === "camera-fallback") showMediaNotice("camera", e.reason); });
  }

  /* ---------------- citation chips in existing citation list ---------------- */
  function decorateCitationList(list) {
    const el = $("ailCitationList");
    if (!el || !Array.isArray(list) || !list.length) return;
    const row = document.createElement("div");
    row.className = "ail-chip-row";
    row.innerHTML = drawer.chipsHtml(list);
    el.prepend(row);
  }

  /* ---------------- adversarial viewer ---------------- */
  const viewer = new AdversarialViewer({ container: $("ailAdversarialView"), drawer });
  const advStatus = $("ailAdvStatus");
  let debate = null;
  viewer.render(null);

  function showDebate(payload, opts) {
    debate = extractDebate(payload);
    const d = viewer.render(payload, opts);
    if (debate && debate.execution_status) setModelState(debate.execution_status);
    return d;
  }

  async function loadDebate(route) {
    advStatus.textContent = "正在向 /api/legal/" + route + " 取得六輪攻防結果…";
    try {
      const res = await api.call(route, { case: (() => { const s = ($("ailCaseSummary") && $("ailCaseSummary").value) || ""; return { case_summary: s, summary: s }; })(), options: { run_six_round_debate: true } }, { confidential: true });
      if (!extractDebate(res)) {
        advStatus.textContent = "後端已回應，但沒有六輪攻防 rounds 資料。";
        return;
      }
      showDebate(res, { sourceLabel: "來源：/api/legal/" + route });
      advStatus.textContent = "已載入 /api/legal/" + route + " 的六輪攻防結果（需人工覆核）。";
    } catch (err) {
      const info = describeLegalApiFailure(err && err.toJSON ? err.toJSON() : { message: String(err), code: "" }, { endpointLabel: "/api/legal/" + route });
      advStatus.textContent = info.notice;
      advStatus.dataset.errorCode = info.error_code || "";
      advStatus.dataset.executionStatus = info.execution_status || "";
      advStatus.dataset.fallbackExecutionStatus = info.fallback_execution_status || "";
      if (info.fallback_to_rules && typeof setModelState === "function") setModelState("RULE_ONLY");
    }
  }
  $("ailAdvLoadStrategy").addEventListener("click", () => loadDebate("strategy"));
  $("ailAdvLoadOpponent").addEventListener("click", () => loadDebate("opponent-analysis"));
  $("ailAdvFixture").addEventListener("click", () => {
    showDebate(structuralDebateFixture(), { fixture: true });
    advStatus.textContent = "已載入結構範例（STRUCTURAL_OFFLINE）：僅供檢視欄位，不是真實法律推理。";
  });
  $("ailAdvJsonLoad").addEventListener("click", () => {
    try {
      const payload = JSON.parse($("ailAdvJson").value);
      if (!extractDebate(payload)) { advStatus.textContent = "JSON 中找不到 rounds 陣列。"; return; }
      showDebate(payload, { sourceLabel: "來源：使用者貼上的 JSON（內容未查證）" });
      advStatus.textContent = "已載入貼上的 JSON。";
    } catch (err) {
      advStatus.textContent = "JSON 格式錯誤：" + String(err && err.message || err);
    }
  });

  /* ---------------- timeline ---------------- */
  let timeline = [];
  let order = "asc";
  try { timeline = JSON.parse(sessionStorage.getItem(TL_KEY) || "[]"); } catch (_) { timeline = []; }
  const saveTl = () => { try { sessionStorage.setItem(TL_KEY, JSON.stringify(timeline)); } catch (_) { /* noop */ } };
  function renderTimeline() {
    const list = $("ailTimeline");
    const sorted = sortTimeline(timeline, order);
    list.innerHTML = sorted.length ? sorted.map((e) => '<li class="ail-tl-item" data-tl="' + esc(e.id) + '"><span class="ail-tl-date">' + esc(e.date || "日期未填") + '</span> <strong>' + esc(e.title) + "</strong>"
      + (e.source ? ' <span class="ail-muted">來源：' + esc(e.source) + "</span>" : "")
      + ' <span class="ail-tl-status" data-status="' + esc(e.status) + '">' + esc(e.status) + "</span>"
      + (e.origin_type ? ' <span class="ail-origin-badge" data-origin="' + esc(e.origin_type) + '">' + esc(e.origin_type === "CLIENT_STATEMENT" ? "客戶陳述" : e.origin_type === "DOCUMENT_RECORD" ? "文件記載" : e.origin_type === "AI_INFERENCE" ? "規則／模型推論" : "來源未標記") + "</span>" : "")
      + ' <button type="button" class="ail-link-btn" data-tl-remove="' + esc(e.id) + '">刪除</button></li>').join("")
      : '<li class="ail-muted">尚無事件。可新增案件里程碑。</li>';
  }
  $("ailTimelineForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const title = $("ailTlTitle").value.trim();
    if (!title) return;
    timeline.push(makeTimelineEvent({ date: $("ailTlDate").value, title, source: $("ailTlSource").value, status: $("ailTlStatus").value }));
    saveTl();
    renderTimeline();
    $("ailTimelineForm").reset();
    renderDocPreview();
  });
  $("ailTlSort").addEventListener("click", () => {
    order = order === "asc" ? "desc" : "asc";
    $("ailTlSort").dataset.order = order;
    $("ailTlSort").textContent = order === "asc" ? "排序：日期由舊到新" : "排序：日期由新到舊";
    renderTimeline();
  });
  $("ailTimeline").addEventListener("click", (e) => {
    const id = e.target.getAttribute && e.target.getAttribute("data-tl-remove");
    if (!id) return;
    timeline = timeline.filter((x) => x.id !== id);
    saveTl();
    renderTimeline();
    renderDocPreview();
  });
  renderTimeline();

  /* ---------------- evidence confirmation dialog (checkbox) ---------------- */
  function askConfirmDialog(docName) {
    return new Promise((resolve) => {
      const back = document.createElement("div");
      back.className = "ail-modal-backdrop";
      back.id = "ailConfirmEvidenceDialog";
      back.innerHTML = '<div class="ail-modal" role="dialog" aria-modal="true" aria-labelledby="ailCfmTitle">'
        + '<h2 id="ailCfmTitle">確認為證據</h2>'
        + "<p>文件：<strong>" + esc(docName) + "</strong></p>"
        + "<p>OCR 或文字抽取結果可能有錯字或遺漏。只有在您逐頁核對後，這份文件才會列為「已確認證據」，並可送出分析或用於文書。</p>"
        + '<label class="ail-check"><input type="checkbox" id="ailCfmCheck"> 我已逐頁核對此文件的辨識結果</label>'
        + '<div class="ail-controls"><button type="button" class="ail-btn ail-btn-primary" id="ailCfmOk" disabled>確認為證據</button>'
        + '<button type="button" class="ail-btn" id="ailCfmCancel">取消</button></div></div>';
      document.body.appendChild(back);
      const check = back.querySelector("#ailCfmCheck");
      const ok = back.querySelector("#ailCfmOk");
      const done = (v) => { back.remove(); document.removeEventListener("keydown", onKey); resolve(v); };
      const onKey = (ev) => { if (ev.key === "Escape") done(false); };
      document.addEventListener("keydown", onKey);
      check.addEventListener("change", () => { ok.disabled = !check.checked; });
      ok.addEventListener("click", () => done(check.checked));
      back.querySelector("#ailCfmCancel").addEventListener("click", () => done(false));
      check.focus();
    });
  }

  async function confirmWithReview(id) {
    const d = docs.documents.find((x) => x.id === id);
    if (!d) return false;
    const ok = await askConfirmDialog(d.meta.name);
    if (!ok) return false;
    docs.confirmEvidence(id, { reviewed: true });
    return true;
  }

  // Replace the Steps 1–3 window.confirm handler with the checkbox dialog.
  const docList = $("ailDocList");
  docList.addEventListener("click", async (e) => {
    const t = e.target.closest && e.target.closest("[data-confirm]");
    if (!t) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    try { await confirmWithReview(t.getAttribute("data-confirm")); }
    catch (err) { $("ailOcrStatus").textContent = String(err && err.message || err); }
  }, true);

  /* ---------------- evidence ledger ---------------- */
  function renderLedger() {
    const el = $("ailEvidenceLedger");
    const rows = evidenceLedgerRows(docs.documents, citationFor);
    if (!rows.length) { el.innerHTML = '<p class="ail-muted">尚無上傳或拍攝的文件。</p>'; return; }
    el.innerHTML = '<div class="ail-table-scroll"><table class="ail-ledger-table"><thead><tr><th>文件</th><th>三層狀態</th><th>SHA-256</th><th>頁數</th><th>頁碼引用</th><th>操作</th></tr></thead><tbody>'
      + rows.map((r) => "<tr data-ledger=\"" + esc(r.id) + "\" data-tier=\"" + esc(r.tier) + "\"><td>" + esc(r.name) + "</td>"
        + '<td><span class="ail-tier-badge" data-tier="' + esc(r.tier) + '">' + esc(r.tierLabel) + "</span><br><span class=\"ail-muted\">" + esc(r.tier) + "</span></td>"
        + "<td><code>" + (r.sha256 ? esc(r.sha256.slice(0, 16)) + "…" : "—") + "</code></td><td>" + r.pageCount + "</td>"
        + "<td>" + esc(r.citations.join("；") || "—") + "</td><td>"
        + (r.canConfirm ? '<button type="button" class="ail-btn" data-ledger-confirm="' + esc(r.id) + '">確認為證據</button>' : "")
        + (r.canUndo ? '<button type="button" class="ail-btn" data-ledger-undo="' + esc(r.id) + '">撤回確認</button>' : "")
        + (!r.canConfirm && !r.canUndo ? '<span class="ail-muted">' + (r.status === "done" ? "" : esc(r.status)) + "</span>" : "")
        + "</td></tr>").join("")
      + "</tbody></table></div>";
  }
  $("ailEvidenceLedger").addEventListener("click", async (e) => {
    const c = e.target.closest && e.target.closest("[data-ledger-confirm]");
    const u = e.target.closest && e.target.closest("[data-ledger-undo]");
    try {
      if (c) await confirmWithReview(c.getAttribute("data-ledger-confirm"));
      if (u) docs.unconfirmEvidence(u.getAttribute("data-ledger-undo"));
    } catch (err) { $("ailOcrStatus").textContent = String(err && err.message || err); }
  });
  docs.on((e) => {
    if (["document-added", "document-processed", "document-removed", "page-done", "evidence-tier"].includes(e.type)) { renderLedger(); renderDocPreview(); }
  });
  renderLedger();

  /* ---------------- documents ---------------- */
  let currentType = DOCUMENT_TYPES[0].id;
  let backendDoc = null;
  let backendCitations = null;
  const typesEl = $("ailDocTypes");
  typesEl.innerHTML = DOCUMENT_TYPES.map((t) => '<button type="button" role="tab" class="ail-btn ail-doc-type" data-doc-type="' + t.id + '" aria-selected="' + (t.id === currentType) + '">' + esc(t.label) + "</button>").join("");
  typesEl.addEventListener("click", (e) => {
    const b = e.target.closest && e.target.closest("[data-doc-type]");
    if (!b) return;
    currentType = b.getAttribute("data-doc-type");
    backendDoc = null;
    typesEl.querySelectorAll("[data-doc-type]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    renderDocPreview();
  });

  function currentCitations() {
    if (backendCitations) return backendCitations;
    if (debate) {
      const all = [];
      for (const r of debate.rounds || []) for (const c of (r.data_citations || r.citations || [])) all.push(c);
      return all;
    }
    return [];
  }

  function currentDoc() {
    if (backendDoc) return backendDoc;
    const confirmed = evidenceLedgerRows(docs.confirmedDocuments(), citationFor);
    const adverse = debate ? (debate.adverse_facts || (debate.final_report && debate.final_report.adverse_facts_summary) || []) : [];
    return buildStructuralDocument(currentType, {
      caseSummary: $("ailCaseSummary").value.trim(),
      timeline: sortTimeline(timeline, "asc"),
      confirmedEvidence: confirmed,
      adverseFacts: adverse,
      citations: currentCitations(),
    });
  }

  function docExecutionState(doc) {
    if (doc.source === "backend" && doc.execution_status) return doc.execution_status;
    const s = getModelState();
    return s === "MODEL_AVAILABLE" ? "RULE_ONLY" : s; // structural template is never model output
  }

  function renderDocPreview() {
    const doc = currentDoc();
    const cites = currentCitations();
    const n = mandatoryNotices({ executionState: docExecutionState(doc), citations: cites });
    const notice = '<div class="ail-doc-notice"><p><strong>' + esc(n.disclaimer) + "</strong></p><p>" + esc(n.modelLine) + "</p><p>" + esc(n.countLine) + "</p></div>";
    $("ailDocPreview").dataset.docType = doc.type_id || currentType;
    $("ailDocPreview").dataset.source = doc.source;
    $("ailDocPreview").innerHTML = notice + "<h4>" + esc(doc.title) + "</h4>"
      + (doc.source === "structural-template" ? '<p class="ail-fixture-label">STRUCTURAL_OFFLINE · 結構範本，非真實 AI 法律推理；［待填］處需人工填寫與覆核。</p>' : "")
      + (doc.sections || []).map((s) => "<h5>" + esc(s.heading) + "</h5><pre>" + esc(s.content || "") + "</pre>").join("")
      + (cites.length ? '<div class="ail-chip-row">' + drawer.chipsHtml(cites) + "</div>" : "")
      + appendixHtml(buildExportAppendix(doc, cites, jurisdictionGetter()))
      + notice;
  }
  $("ailCaseSummary").addEventListener("input", () => renderDocPreview());
  renderDocPreview();

  $("ailDocFromBackend").addEventListener("click", async () => {
    const t = DOCUMENT_TYPES.find((x) => x.id === currentType);
    $("ailDocStatus").textContent = "正在向 /api/legal/documents 取得「" + t.label + "」草稿…";
    try {
      const res = await api.documents({ case: { case_summary: $("ailCaseSummary").value.trim(), summary: $("ailCaseSummary").value.trim(), requested_document_type: t.label }, options: { document_type: t.label } }, { confidential: true });
      const d = extractBackendDocument(res);
      if (!d) { $("ailDocStatus").textContent = "後端已回應，但沒有文件草稿。"; return; }
      backendDoc = d;
      backendCitations = Array.isArray(d.source_citations) ? d.source_citations : null;
      setModelState(modelExecutionStateFromResponse(res));
      renderDocPreview();
      $("ailDocStatus").textContent = "已載入後端草稿（需人工覆核）。";
    } catch (err) {
      const info = describeLegalApiFailure(err && err.toJSON ? err.toJSON() : { message: String(err), code: "" }, { endpointLabel: "/api/legal/documents" });
      $("ailDocStatus").textContent = info.notice + "目前顯示結構範本。";
      $("ailDocStatus").dataset.errorCode = info.error_code || "";
      $("ailDocStatus").dataset.executionStatus = info.execution_status || "";
      $("ailDocStatus").dataset.fallbackExecutionStatus = info.fallback_execution_status || "";
      if (info.fallback_to_rules && typeof setModelState === "function") setModelState("RULE_ONLY");
    }
  });

  function exportDoc(format) {
    const doc = currentDoc();
    const text = exportText(doc, { executionState: docExecutionState(doc), citations: currentCitations(), format, jurisdiction: jurisdictionGetter() });
    const name = (doc.document_type || "文書") + "-草稿." + format;
    downloadText(name, text, format === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8");
    $("ailDocStatus").textContent = "已產生 " + name + "（含非持牌律師聲明、模型執行狀態與引用查證狀態摘要）。";
    return text;
  }
  $("ailExportTxt").addEventListener("click", () => exportDoc("txt"));
  $("ailExportMd").addEventListener("click", () => exportDoc("md"));
  $("ailExportPrint").addEventListener("click", () => {
    const doc = currentDoc();
    $("ailPrintArea").innerHTML = printHtml(doc, { executionState: docExecutionState(doc), citations: currentCitations(), jurisdiction: jurisdictionGetter() });
    window.print();
  });

  /** Wave 3: append events (e.g. intake answers) into the same in-memory timeline. */
  function addTimelineEvents(events) {
    let n = 0;
    for (const e of events || []) { if (e && e.title) { timeline.push(e); n += 1; } }
    if (n) { saveTl(); renderTimeline(); renderDocPreview(); }
    return n;
  }
  /** Wave 5: clear in-memory timeline (local purge). */
  function clearTimeline() { timeline = []; saveTl(); renderTimeline(); renderDocPreview(); }
  function setJurisdictionGetter(fn) { if (typeof fn === "function") { jurisdictionGetter = fn; renderDocPreview(); } }
  return { drawer, viewer, decorateCitationList, showMediaNotice, getTimeline: () => timeline.slice(), addTimelineEvents, clearTimeline, setJurisdictionGetter, getCurrentDocument: () => currentDoc(),getCurrentCitations: () => currentCitations().slice(),  getCitations: () => currentCitations().slice(), getDebate: () => debate, exportDoc, renderLedger, renderDocPreview };
}
