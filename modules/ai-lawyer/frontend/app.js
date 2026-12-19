/**
 * AIVAULT AI Lawyer — frontend orchestrator (Bot 04, Phase 1).
 * Wires: confidentiality gate -> digital human -> voice session -> documents/OCR -> /api/legal/* client.
 * Standalone page: /ai-lawyer.html. Does not touch any existing AIVAULT page or module.
 */

import { createLegalApiClient } from "./api/legal-api-client.js";
import { listLawyers, getDefaultLawyer, getLawyer } from "./avatar/lawyer-registry.js";
import { DigitalHumanEngine, loadChineseVisemeTable } from "./avatar/digital-human-engine.js";
import { VoiceSessionController } from "./voice/voice-session-controller.js";
import { DocumentOcrController, citationFor } from "./document/document-ocr-controller.js";
import { ConfidentialityGate } from "./ui/confidentiality-gate.js";
import { getCapabilityReport } from "./utils/device-compat.js";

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

  const api = createLegalApiClient();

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
  const avatar = new DigitalHumanEngine($("ailAvatarStage"), { persona: lawyer });
  const rendererLabel = $("ailRendererLabel");
  avatar.on((e) => {
    if (e.type === "ready" || e.type === "renderer-fallback") rendererLabel.textContent = `渲染：${avatar.rendererKind}`;
  });
  const rendererKind = await avatar.init();
  rendererLabel.textContent = `渲染：${rendererKind}`;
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
    if (e.type === "state") {
      stateEl.dataset.state = e.to;
      stateEl.textContent = STATE_LABEL[e.to] || e.to;
      interruptBtn.disabled = !(e.to === "ai_speaking" || e.to === "thinking");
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
    if (e.type === "backend-unavailable") backendLabel.textContent = `後端：${e.endpoint} 無法連線（NOT VERIFIED）`;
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

  function renderDocs() {
    docList.innerHTML = docs.documents.map((d) => `
      <li class="ail-doc" data-doc="${esc(d.id)}">
        <h3>${esc(d.meta.name)} <span class="ail-muted">· ${esc(d.kind)} · ${(d.meta.size / 1024).toFixed(0)} KB · ${esc(d.status)}${d.meta.sha256 ? ` · SHA-256 ${esc(d.meta.sha256.slice(0, 12))}…` : ""}</span></h3>
        ${d.error ? `<p class="ail-no">${esc(d.error)}</p>` : ""}
        ${d.warning ? `<p class="ail-muted">${esc(d.warning)}</p>` : ""}
        ${d.pages.map((p) => `
          <details class="ail-page">
            <summary>${esc(citationFor(d.meta.name, p.pageNumber))} · 來源：${esc(p.source)}${p.confidence != null ? ` · 信心 ${Math.round(p.confidence * 100)}%` : ""}</summary>
            <pre>${esc(p.text || "（未辨識出文字）")}</pre>
            ${p.warnings && p.warnings.length ? `<p class="ail-no">${esc(p.warnings.join("；"))}</p>` : ""}
          </details>`).join("")}
        <button type="button" class="ail-link-btn" data-remove="${esc(d.id)}">移除此文件</button>
      </li>`).join("");
    submitEvidenceBtn.disabled = !docs.documents.some((d) => d.status === "done");
  }
  docList.addEventListener("click", (e) => {
    const id = e.target && e.target.getAttribute && e.target.getAttribute("data-remove");
    if (id) docs.removeDocument(id);
  });

  docs.on((e) => {
    if (e.type === "ocr-status") ocrStatus.textContent = e.message;
    if (e.type === "ocr-progress") ocrStatus.textContent = `OCR：${e.status}${typeof e.progress === "number" ? ` ${Math.round(e.progress * 100)}%` : ""}`;
    if (["document-added", "document-processed", "document-removed", "page-done"].includes(e.type)) renderDocs();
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
      const issues = (res && (res.issues || res.legal_issues)) || [];
      evidenceResult.innerHTML = issues.length
        ? `<h3>法律爭點（需人工覆核）</h3>` + issues.map((it) => `<div class="ail-issue"><strong>${esc(it.title || it.issue || "爭點")}</strong><div>${esc(it.summary || it.description || "")}</div>${Array.isArray(it.citations) ? `<div class="ail-muted">引用：${esc(it.citations.map((c) => (typeof c === "string" ? c : c.citation || "")).join("；"))}</div>` : ""}</div>`).join("")
        : `<p class="ail-muted">後端已回應，但沒有爭點清單。原始回應：</p><pre>${esc(JSON.stringify(res, null, 2))}</pre>`;
    } catch (err) {
      const info = err && err.toJSON ? err.toJSON() : { message: String(err) };
      evidenceResult.innerHTML = `<p class="ail-no">/api/legal/evidence 無法完成：${esc(info.message)}（${esc(info.code)}）。文件辨識結果仍保留於上方，可稍後重試。</p>`;
    } finally {
      submitEvidenceBtn.disabled = !docs.documents.some((d) => d.status === "done");
    }
  });

  // ---------- backend health (best-effort) ----------
  api.health({ timeoutMs: 8000 })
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

  // expose for manual debugging in dev preview only (no secrets)
  globalThis.__AIVAULT_AI_LAWYER__ = { gate, api, avatar, voice, docs, report };
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", main);
else main();
