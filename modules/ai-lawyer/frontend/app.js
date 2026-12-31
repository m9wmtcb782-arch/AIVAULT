/**
 * AIVAULT AI Lawyer — frontend orchestrator (Bot 04, Phase 1).
 * Wires: confidentiality gate -> digital human -> voice session -> documents/OCR -> /api/legal/* client.
 * Standalone page: /ai-lawyer.html. Does not touch any existing AIVAULT page or module.
 */

import { createLegalApiClient, resolveMultiplexerEndpoint, createHostAuthHeadersProvider, describeLegalApiFailure } from "./api/legal-api-client.js";
import { listLawyers, getDefaultLawyer, getLawyer } from "./avatar/lawyer-registry.js";
import { DigitalHumanEngine, loadChineseVisemeTable } from "./avatar/digital-human-engine.js";
import { VoiceSessionController } from "./voice/voice-session-controller.js";
import { DocumentOcrController, citationFor } from "./document/document-ocr-controller.js";
import { ConfidentialityGate } from "./ui/confidentiality-gate.js";
import { getCapabilityReport } from "./utils/device-compat.js";
import { initWave2 } from "./ui/wave2-controller.js";
import { initWave3 } from "./ui/wave3-controller.js";
import { initWave4 } from "./ui/wave4-controller.js";
import { initWave5 } from "./ui/wave5-controller.js";
import { initWave6 } from "./ui/wave6-controller.js";
import { initWave7 } from "./ui/wave7-controller.js";
import { resolvePreviewTransport } from "./contracts/wave4-contracts.js";
import {
  SOURCE_CITATION_FIELDS, validateSourceCitation, VERIFICATION_STATUS_LABELS,
  MODEL_EXECUTION_STATES, describeModelExecutionState, modelExecutionStateFromResponse, normalizeModelExecutionState,
  EVIDENCE_TIERS, EVIDENCE_TIER_LABELS, EVIDENCE_TIER_DESCRIPTIONS, LEGAL_ROUTE_LIST,
} from "./contracts/legal-contracts.js";

const $ = (id) => document.getElementById(id);

const STATE_LABEL = {
  idle: "待機",
  listening: "聆聽中",
  user_speaking: "您正在說話",
  thinking: "思考中",
  ai_speaking: "回覆中",
  error: "發生錯誤",
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function main() {
  const gate = new ConfidentialityGate({ bannerEl: $("ailDisclosureBanner") });
  gate.renderBanner();

  const params = new URLSearchParams(location.search);
  // Wave 4: static offline preview (?transport=offline, or local static preview without a configured backend)
  // skips the background health probe so the console stays clean. ?transport=multiplexer|direct are unchanged.
  const previewTransport = resolvePreviewTransport(location.search, location.hostname);
  // Wave 9: explicit baseUrl / ?mux= / Supabase default for explicit multiplexer mode on *.github.io.
  // Offline preview (incl. *.github.io without ?transport=) never resolves to the Supabase endpoint and makes 0 network calls.
  const muxResolution = resolveMultiplexerEndpoint({
    mux: params.get("mux"),
    // ?api= is a Wave 4 "backend configured" flag; only treat it as a base URL when it is an http(s) URL or absolute path.
    baseUrl: /^(https?:\/\/|\/(?!\/))/i.test(params.get("api") || "") ? params.get("api") : null,
    hostname: location.hostname,
    transport: previewTransport.transport,
    offline: previewTransport.offline,
  });
  const api = createLegalApiClient({
    transport: previewTransport.transport === "direct" ? "direct" : "multiplexer",
    multiplexerEndpoint: muxResolution.multiplexerEndpoint,
    ...(muxResolution.baseUrl ? { baseUrl: muxResolution.baseUrl } : {}),
    // Wave 9: runtime-injected session JWT / anon key only; nothing hardcoded.
    getAuthHeaders: createHostAuthHeadersProvider(globalThis),
    onModelState: (info) => renderModelState(info.state),
    onConfidentialityBlock: (err) => showPrivacyWarning(err),
  });

  // ---------- model execution state (Ch. 13) ----------
  let currentModelState = MODEL_EXECUTION_STATES.STRUCTURAL_OFFLINE;
  function renderModelState(state) {
    currentModelState = normalizeModelExecutionState(state);
    const el = $("ailModelState");
    if (!el) return;
    const info = describeModelExecutionState(state);
    el.dataset.state = info.state;
    el.dataset.severity = info.severity;
    el.innerHTML = `<span class="ail-model-badge" data-state="${esc(info.state)}">模型執行狀態：${esc(info.state)}（${esc(info.label)}）</span><span class="ail-model-notice">${esc(info.notice)}</span>`;
  }
  // No backend has confirmed a live model yet, so start from the offline structural state.
  renderModelState(MODEL_EXECUTION_STATES.STRUCTURAL_OFFLINE);

  function showPrivacyWarning(err) {
    const el = $("ailPrivacyWarning");
    const msg = `🔒 機密保護：${err && err.message ? err.message : "已阻止將機密案件資料送往公開搜尋。"}`;
    if (el) { el.hidden = false; el.textContent = msg; }
    addMessage("system", msg);
  }

  // ---------- citations (Ch. 4 / Ch. 10) ----------
  function renderCitations(list) {
    const el = $("ailCitationList");
    if (!el) return;
    const items = Array.isArray(list) ? list : [];
    if (!items.length) {
      el.innerHTML = '<p class="ail-muted">尚無後端回傳的法源引用。沒有來源的內容一律視為未查證。</p>';
      return;
    }
    el.innerHTML = items.map((raw) => {
      const v = validateSourceCitation(raw);
      const c = v.citation;
      const st = c.verification_status;
      const rows = SOURCE_CITATION_FIELDS.map((f) => {
        const val = c[f.name];
        const empty = val === null || val === undefined || val === "";
        const shown = f.name === "verification_status" ? `${esc(st)}（${esc(VERIFICATION_STATUS_LABELS[st] || "")}）` : esc(val);
        return `<tr><td>${esc(f.name)}<br><span class="ail-muted">${esc(f.label)}</span></td><td class="${empty ? "ail-missing" : ""}">${empty ? "—（未提供）" : shown}</td></tr>`;
      }).join("");
      return `<article class="ail-citation">
        <h3>${esc(c.title || c.citation || c.source_id || "未命名來源")} <span class="ail-vbadge" data-status="${esc(st)}">${esc(st)} · ${esc(VERIFICATION_STATUS_LABELS[st] || "")}</span></h3>
        ${v.valid ? "" : `<p class="ail-missing">欄位不完整或格式錯誤：${esc([...v.missing.map((m) => "缺少 " + m), ...v.errors].join("；"))}</p>`}
        <details><summary>顯示 20 個來源欄位</summary><table>${rows}</table></details>
      </article>`;
    }).join("");
  }
  function collectCitations(res) {
    if (!res || typeof res !== "object") return [];
    const pools = [res.citations, res.sources, res.data && res.data.citations, res.data && res.data.sources];
    return pools.find((x) => Array.isArray(x)) || [];
  }

  // ---------- lawyer selector ----------
  const select = $("ailLawyerSelect");
  for (const p of listLawyers()) {
    const o = document.createElement("option");
    o.value = p.id;
    o.textContent = `${p.name}｜${p.title}${p.status !== "active" ? "（預留）" : ""}`;
    if (p.status !== "active") o.disabled = true;
    select.appendChild(o);
  }
  let lawyer = getDefaultLawyer();
  select.value = lawyer.id;

  // ---------- avatar ----------
  // Reuse the existing Dark Star female GLB through the AI Lawyer's own renderer.
  // This does not mount or alter Dark Star's chat/voice page or its identity runtime.
  const avatar = new DigitalHumanEngine($("ailAvatarEngine"), { persona: lawyer });
  const rendererLabel = $("ailRendererLabel");
  avatar.on((e) => {
    if (e.type === "ready") rendererLabel.textContent = `渲染：暗星女性數字人（${e.renderer}）`;
    if (e.type === "renderer-fallback") rendererLabel.textContent = "渲染：程式繪製備援（非原始 3D 模型）";
  });
  const rendererKind = await avatar.init();
  rendererLabel.textContent = `渲染：暗星女性數字人（${rendererKind}）`;
  loadChineseVisemeTable().catch(() => {});

  select.addEventListener("change", () => {
    const p = getLawyer(select.value);
    if (p && p.status === "active") {
      lawyer = p;
      avatar.setPersona(p);
      voice.setLawyer(p);
      $("ailLawyerName").textContent = p.name;
      $("ailLawyerTitle").textContent = p.title;
    }
  });

  // ---------- transcript UI ----------
  const transcriptEl = $("ailTranscript");
  const interimEl = $("ailInterim");
  function addMessage(role, text, extra = {}) {
    const li = document.createElement("li");
    li.className = `ail-msg ail-msg-${role}`;
    const roleName = role === "user" ? "您" : role === "assistant" ? `${lawyer.name}（AI，需人工覆核）` : "系統";
    li.innerHTML = `${role !== "system" ? `<span class="ail-role">${esc(roleName)}</span>` : ""}${esc(text)}${extra.interrupted ? '<span class="ail-flag">（已被插話中斷）</span>' : ""}`;
    transcriptEl.appendChild(li);
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
    return li;
  }

  // ---------- voice ----------
  const voice = new VoiceSessionController({ api, avatar, lawyer, isConsentGranted: () => gate.isGranted() });
  const stateEl = $("ailVoiceState");
  const startBtn = $("ailStartVoice");
  const stopBtn = $("ailStopVoice");
  const interruptBtn = $("ailInterrupt");
  const micLevel = $("ailMicLevel");
  const backendLabel = $("ailBackendLabel");
  let lastAssistantEl = null;

  voice.on((e) => {
    if (e.type === "legal-routing") {
      if (e.isLegal && Array.isArray(e.domains) && e.domains.length) {
        const labels = e.domains.map((d) => d.label).join("、");
        addMessage("system", `暗星法律領域初步辨識：${labels}。這是規則式路由提示，尚未代表法源查證或法律結論。`);
      } else if (e.reason === "NO_LEGAL_SIGNAL") {
        addMessage("system", "目前未偵測到明確法律領域，將保留暗星一般問答方式；若要法律分析，請補充法域或法律爭點。");
      } else if (e.needsClarification) {
        addMessage("system", "法律領域線索不足，暗星不會自行假定法律結論；請補充法域或問題背景。");
      }
    }
    if (e.type === "state") {
      stateEl.dataset.state = e.to;
      stateEl.textContent = STATE_LABEL[e.to] || e.to;
      interruptBtn.disabled = !(e.to === "ai_speaking" || e.to === "thinking");
      avatar.setMode(e.to === "listening" || e.to === "user_speaking" ? "listening" : e.to === "thinking" ? "thinking" : e.to === "idle" ? "idle" : "speaking");
    }
    if (e.type === "transcript") {
      if (!e.final) { interimEl.textContent = e.text ? `辨識中：${e.text}` : ""; return; }
      interimEl.textContent = "";
      const el = addMessage(e.role, e.text, e);
      if (e.role === "assistant") lastAssistantEl = el;
    }
    if (e.type === "barge-in") {
      if (lastAssistantEl && !lastAssistantEl.querySelector(".ail-flag")) lastAssistantEl.insertAdjacentHTML("beforeend", '<span class="ail-flag">（已被插話中斷）</span>');
      addMessage("system", "已中斷 AI 回覆，請繼續說。");
    }
    if (e.type === "mic-level") micLevel.style.width = `${Math.min(100, Math.round(e.level * 300))}%`;
    if (e.type === "case") $("ailCaseLabel").textContent = `案件：${e.caseId || "尚未建立"}`;
    if (e.type === "backend-unavailable" && e.error && e.error.code === "CONFIDENTIAL_IN_PUBLIC_SEARCH") showPrivacyWarning(e.error);
    if (e.type === "backend-unavailable") {
      const f = e.error && (e.error.error_code || e.error.status) ? describeLegalApiFailure(e.error, { endpointLabel: e.endpoint }) : null;
      backendLabel.textContent = f ? "後端：" + f.notice : `後端：${e.endpoint} 無法連線（NOT VERIFIED）`;
    }
    if (e.type === "session") backendLabel.textContent = "後端：語音工作階段已建立";
    if (e.type === "notice") addMessage("system", e.message);
    if (e.type === "mic-error") addMessage("system", e.message);
    if (e.type === "input-mode") addMessage("system", `語音輸入模式：${e.mode}`);
    if (e.type === "recognition-error" && e.code && e.code !== "no-speech" && e.code !== "aborted") addMessage("system", `語音辨識訊息：${e.code}`);
  });

  gate.on((e) => {
    if (e.type === "consent-revoked") {
      voice.stop();
      docs.stopCamera();
      $("ailCameraBox").hidden = true;
      addMessage("system", "已撤回同意，麥克風與相機已停止。");
      startBtn.disabled = false;
      stopBtn.disabled = true;
    }
  });

  startBtn.addEventListener("click", async () => {
    if (!(await gate.ensureConsent("voice"))) return;
    try {
      await voice.start();
      startBtn.disabled = true;
      stopBtn.disabled = false;
    } catch (err) {
      addMessage("system", String(err && err.message || err));
    }
  });
  stopBtn.addEventListener("click", () => {
    voice.stop();
    stateEl.dataset.state = "idle";
    stateEl.textContent = STATE_LABEL.idle;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    interruptBtn.disabled = true;
    micLevel.style.width = "0%";
  });
  interruptBtn.addEventListener("click", () => voice.bargeIn("button"));

  $("ailTextForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const input = $("ailTextInput");
    const text = input.value.trim();
    if (!text) return;
    if (!(await gate.ensureConsent("text"))) return;
    input.value = "";
    if (voice.state === "ai_speaking" || voice.state === "thinking") voice.bargeIn("typed-input");
    await voice.sendUserText(text, { channel: "text" });
  });

  // ---------- documents ----------
  const docs = new DocumentOcrController({ api, isConsentGranted: () => gate.isGranted(), getCaseId: () => voice.caseId });
  const docList = $("ailDocList");
  const ocrStatus = $("ailOcrStatus");
  const submitEvidenceBtn = $("ailSubmitEvidence");
  const evidenceResult = $("ailEvidenceResult");

  function tierBadge(tier) {
    const t = tier || EVIDENCE_TIERS.DISPLAY_IMAGE;
    return `<span class="ail-tier-badge" data-tier="${esc(t)}" title="${esc(EVIDENCE_TIER_DESCRIPTIONS[t] || "")}">${esc(EVIDENCE_TIER_LABELS[t] || t)}</span>`;
  }

  function renderDocs() {
    docList.innerHTML = docs.documents.map((d) => {
      const tier = d.evidenceTier || EVIDENCE_TIERS.DISPLAY_IMAGE;
      const actions = [];
      if (tier === EVIDENCE_TIERS.OCR_RESULT && d.status === "done") actions.push(`<button type="button" class="ail-btn" data-confirm="${esc(d.id)}">✔ 我已逐頁核對，確認為證據</button>`);
      if (tier === EVIDENCE_TIERS.CONFIRMED_EVIDENCE) actions.push(`<button type="button" class="ail-btn" data-unconfirm="${esc(d.id)}">撤回確認</button>`);
      actions.push(`<button type="button" class="ail-link-btn" data-remove="${esc(d.id)}">移除此文件</button>`);
      return `
      <li class="ail-doc" data-doc="${esc(d.id)}" data-tier="${esc(tier)}">
        <h3>${esc(d.meta.name)} ${tierBadge(tier)} <span class="ail-muted">· ${esc(d.kind)} · ${(d.meta.size / 1024).toFixed(0)} KB · ${esc(d.status)}${d.meta.sha256 ? ` · SHA-256 ${esc(d.meta.sha256.slice(0, 12))}…` : ""}</span></h3>
        <p class="ail-muted">${esc(EVIDENCE_TIER_DESCRIPTIONS[tier] || "")}${d.confirmedAt ? ` · 確認時間 ${esc(d.confirmedAt)}` : ""}</p>
        ${tier !== EVIDENCE_TIERS.CONFIRMED_EVIDENCE ? `<p class="ail-missing">此項目尚未確認，不會送出分析，也不可當作已確認證據引用。</p>` : ""}
        ${d.previewUrl && d.kind === "image" && tier === EVIDENCE_TIERS.DISPLAY_IMAGE ? `<img src="${esc(d.previewUrl)}" alt="展示影像（未查證）" style="max-width:100%;border-radius:8px">` : ""}
        ${d.error ? `<p class="ail-no">${esc(d.error)}</p>` : ""}
        ${d.warning ? `<p class="ail-muted">${esc(d.warning)}</p>` : ""}
        ${d.pages.map((p) => `
          <details class="ail-page">
            <summary>${esc(citationFor(d.meta.name, p.pageNumber))} · 來源：${esc(p.source)}${p.confidence != null ? ` · 信心 ${Math.round(p.confidence * 100)}%` : ""} · ${esc(EVIDENCE_TIER_LABELS[tier])}</summary>
            <pre>${esc(p.text || "（未辨識出文字）")}</pre>
            ${p.warnings && p.warnings.length ? `<p class="ail-no">${esc(p.warnings.join("；"))}</p>` : ""}
          </details>`).join("")}
        <div class="ail-controls">${actions.join("")}</div>
      </li>`;
    }).join("");
    submitEvidenceBtn.disabled = docs.confirmedDocuments().length === 0;
  }
  docList.addEventListener("click", (e) => {
    const t = e.target;
    if (!t || !t.getAttribute) return;
    const id = t.getAttribute("data-remove");
    if (id) { docs.removeDocument(id); return; }
    const cid = t.getAttribute("data-confirm");
    if (cid) {
      if (!confirm("請確認您已逐頁核對 OCR 辨識結果。確認後此文件才會列為「已確認證據」。")) return;
      try { docs.confirmEvidence(cid); } catch (err) { ocrStatus.textContent = String(err && err.message || err); }
      return;
    }
    const uid = t.getAttribute("data-unconfirm");
    if (uid) { try { docs.unconfirmEvidence(uid); } catch (err) { ocrStatus.textContent = String(err && err.message || err); } }
  });

  docs.on((e) => {
    if (e.type === "ocr-status") ocrStatus.textContent = e.message;
    if (e.type === "ocr-progress") ocrStatus.textContent = `OCR：${e.status}${typeof e.progress === "number" ? ` ${Math.round(e.progress * 100)}%` : ""}`;
    if (["document-added", "document-processed", "document-removed", "page-done", "evidence-tier"].includes(e.type)) renderDocs();
    if (e.type === "document-processed") ocrStatus.textContent = e.document.status === "done" ? `完成：${e.document.meta.name}` : `失敗：${e.document.error}`;
    if (e.type === "camera-fallback") {
      addMessage("system", "此瀏覽器無法直接開啟相機，請改用「拍照上傳（備援）」。");
      $("ailCaptureInput").click();
    }
  });

  async function handleFiles(files, source) {
    // Snapshot before any await: the change handler clears input.value, which empties the live FileList.
    files = Array.from(files || []);
    if (!files.length) return;
    if (!(await gate.ensureConsent("document"))) return;
    try { await docs.processFiles(files, { source }); } catch (err) { ocrStatus.textContent = String(err && err.message || err); }
  }

  const bindFileInput = (id, source) => $(id).addEventListener("change", (e) => {
    const picked = Array.from(e.target.files || []); // copy before clearing
    e.target.value = "";
    handleFiles(picked, source);
  });
  bindFileInput("ailFileInput", "upload");
  bindFileInput("ailCaptureInput", "camera");

  const cameraBox = $("ailCameraBox");
  const video = $("ailCameraVideo");
  $("ailOpenCamera").addEventListener("click", async () => {
    if (!(await gate.ensureConsent("camera"))) return;
    cameraBox.hidden = false;
    try {
      const r = await docs.startCamera(video);
      if (!r.ok) cameraBox.hidden = true;
    } catch (err) { addMessage("system", String(err && err.message || err)); }
  });
  $("ailCaptureFrame").addEventListener("click", async () => {
    try { await docs.captureFrame(video); } catch (err) { ocrStatus.textContent = String(err && err.message || err); }
  });
  $("ailCloseCamera").addEventListener("click", () => { docs.stopCamera(); video.srcObject = null; cameraBox.hidden = true; });

  const dz = $("ailDropZone");
  ["dragenter", "dragover"].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.add("ail-drag"); }));
  ["dragleave", "drop"].forEach((t) => dz.addEventListener(t, (e) => { e.preventDefault(); dz.classList.remove("ail-drag"); }));
  dz.addEventListener("drop", (e) => handleFiles(e.dataTransfer && e.dataTransfer.files, "upload"));

  submitEvidenceBtn.addEventListener("click", async () => {
    if (!(await gate.ensureConsent("evidence"))) return;
    submitEvidenceBtn.disabled = true;
    evidenceResult.textContent = "正在送出 /api/legal/evidence …";
    try {
      const res = await docs.submitEvidence({ consent: gate.getConsentRecord() });
      renderModelState(modelExecutionStateFromResponse(res));
      const cites = collectCitations(res);
      if (cites.length) renderCitationsWithChips(cites);
      const issues = (res && (res.issues || res.legal_issues)) || [];
      evidenceResult.innerHTML = issues.length
        ? `<h3>法律爭點（需人工覆核）</h3>` + issues.map((it) => `<div class="ail-issue"><strong>${esc(it.title || it.issue || "爭點")}</strong><div>${esc(it.summary || it.description || "")}</div>${Array.isArray(it.citations) ? `<div class="ail-muted">引用：${esc(it.citations.map((c) => (typeof c === "string" ? c : c.citation || "")).join("；"))}</div>` : ""}</div>`).join("")
        : `<p class="ail-muted">後端已回應，但沒有爭點清單。原始回應：</p><pre>${esc(JSON.stringify(res, null, 2))}</pre>`;
    } catch (err) {
      const info = describeLegalApiFailure(err && err.toJSON ? err.toJSON() : { message: String(err) }, { endpointLabel: "/api/legal/evidence" });
      evidenceResult.innerHTML = `<p class="ail-no" data-error-code="${esc(info.error_code || "")}" data-execution-status="${esc(info.execution_status || "")}" data-fallback-execution-status="${esc(info.fallback_execution_status || "")}">${esc(info.notice)}文件辨識結果仍保留於上方，可稍後重試。</p>`;
    } finally {
      renderModelState(modelExecutionStateFromResponse(null));
      submitEvidenceBtn.disabled = docs.confirmedDocuments().length === 0;
    }
  });

  // ---------- backend health (best-effort) ----------
  if (previewTransport.offline) {
    backendLabel.textContent = "後端：靜態離線預覽（未連線後端，STRUCTURAL_OFFLINE）";
    backendLabel.dataset.preview = "offline";
    renderModelState(MODEL_EXECUTION_STATES.STRUCTURAL_OFFLINE);
  } else api.health({ timeoutMs: 8000 })
    .then(() => { backendLabel.textContent = "後端：/api/legal/health 可連線"; })
    .catch(() => { backendLabel.textContent = "後端：/api/legal/* 無法連線（尚未部署或未路由）"; });

  // ---------- compatibility report ----------
  const report = getCapabilityReport();
  const yn = (v) => (v ? '<span class="ail-ok">支援</span>' : '<span class="ail-no">不支援</span>');
  const f = report.features;
  $("ailCompatReport").innerHTML = `
    <table>
      <tr><td>裝置類型</td><td>${esc(report.platform.deviceClass)}${report.platform.osVersion ? `（系統版本 ${esc(report.platform.osVersion)}）` : ""}</td></tr>
      <tr><td>安全內容 HTTPS</td><td>${f.secureContext === null ? "未知" : yn(f.secureContext)}</td></tr>
      <tr><td>WebGL / WebGL2</td><td>${yn(f.webgl)} / ${yn(f.webgl2)}</td></tr>
      <tr><td>語音辨識 SpeechRecognition</td><td>${yn(f.speechRecognition)}</td></tr>
      <tr><td>語音合成 speechSynthesis</td><td>${yn(f.speechSynthesis)}</td></tr>
      <tr><td>麥克風／相機 getUserMedia</td><td>${yn(f.getUserMedia)}</td></tr>
      <tr><td>MediaRecorder</td><td>${yn(f.mediaRecorder)}${report.recorderMimeTypes.length ? `（${esc(report.recorderMimeTypes.join(", "))}）` : ""}</td></tr>
      <tr><td>Web Audio</td><td>${yn(f.audioContext)}</td></tr>
      <tr><td>WebAssembly（OCR）</td><td>${yn(f.webAssembly)}</td></tr>
      <tr><td>建議數位人渲染</td><td>${esc(report.strategy.avatarRenderer)}（備援 ${esc(report.strategy.avatarFallback)}）</td></tr>
      <tr><td>建議語音輸入</td><td>${esc(report.strategy.stt)}（備援 ${esc(report.strategy.sttFallback)}）</td></tr>
    </table>
    ${report.notes.length ? `<ul>${report.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}
    <p class="ail-muted">${esc(report.verification)}</p>`;

  // ---------- route / transport info ----------
  const routeInfo = $("ailRouteInfo");
  if (routeInfo) {
    routeInfo.innerHTML = `<p>目前連線方式：<strong>${esc(api.transport)}</strong>${api.transport === "multiplexer" ? `（經 <code>${esc(api.multiplexerEndpoint)}?route=…</code> 分派）` : "（直接呼叫 /api/legal/* 路徑）"}。可用 <code>?transport=direct</code> 切換。</p>
      <table>${LEGAL_ROUTE_LIST.map((r) => `<tr><td><code>${esc(r.path)}</code></td><td>route=<code>${esc(r.route)}</code></td><td>${r.publicSearch ? "公開法源搜尋：禁止夾帶機密案件資料" : "案件資料路由"}</td></tr>`).join("")}</table>`;
  }
  renderCitations([]);

  // ---------- Wave 2: adversarial viewer, citation drawer, case workbench ----------
  const wave2 = initWave2({ api, docs, voice, getModelState: () => currentModelState, setModelState: (s) => renderModelState(s) });
  const baseRenderCitations = renderCitations;
  const renderCitationsWithChips = (list) => { baseRenderCitations(list); wave2.decorateCitationList(list); };

  // expose for manual debugging in dev preview only (no secrets)
  const wave3 = initWave3({ docs, wave2, getModelState: () => currentModelState });
  const wave4 = initWave4({ docs, wave2, wave3 });
  const wave5 = initWave5({ docs, wave2, wave3, getModelState: () => currentModelState });
  const wave6 = initWave6({ docs, wave2, wave3 });
  const wave7 = initWave7({ docs, wave2, wave3, wave4, wave6 });
  globalThis.__AIVAULT_AI_LAWYER__ = { muxResolution, gate, api, avatar, voice, docs, report, renderCitations: renderCitationsWithChips, renderModelState, wave2, wave3, wave4, wave5, wave6, wave7, previewTransport };
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", main);
else main();
