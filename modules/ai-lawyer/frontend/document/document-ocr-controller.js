/**
 * AIVAULT AI Lawyer — document & vision controller (Bot 04, Phase 1).
 *
 * - Camera document capture: getUserMedia({ facingMode: { ideal: "environment" } }) + frame snapshot.
 *   Fallback for iOS / unsupported browsers: <input type="file" accept="image/*,application/pdf" capture="environment">.
 * - Upload PDF / images / contracts (drag & drop supported by UI).
 * - Browser-side OCR, lazy-loaded only when needed:
 *     PDF.js  : native text extraction per page; renders page to canvas for scanned pages.
 *     Tesseract.js (WASM): chi_tra + eng OCR.
 * - Preserves original file metadata, per-page text, page numbers and citation strings (「檔名」第 N 頁).
 * - Submits the evidence package to /api/legal/evidence for legal-issue extraction.
 *
 * Libraries are loaded from public CDNs of the open-source projects (Apache-2.0), the same
 * pattern already used by existing AIVAULT pages. Versions are pinned. Nothing is uploaded
 * to those CDNs; OCR runs locally in the browser.
 */

import {
  EVIDENCE_TIERS, EVIDENCE_TIER_LABELS, transitionEvidenceTier,
} from "../contracts/legal-contracts.js";

export { EVIDENCE_TIERS, EVIDENCE_TIER_LABELS };

export const PDFJS_VERSION = "3.11.174";
export const TESSERACT_VERSION = "5.1.1";
export const PDFJS_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.min.js`;
export const PDFJS_WORKER_URL = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.js`;
export const TESSERACT_URL = `https://cdn.jsdelivr.net/npm/tesseract.js@${TESSERACT_VERSION}/dist/tesseract.min.js`;

export const ACCEPTED_TYPES = Object.freeze(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/gif", "image/bmp"]);
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

const scriptPromises = new Map();

export function loadScript(src) {
  if (typeof document === "undefined") return Promise.reject(new Error("document 不可用"));
  if (scriptPromises.has(src)) return scriptPromises.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.crossOrigin = "anonymous";
    s.onload = () => resolve(true);
    s.onerror = () => { scriptPromises.delete(src); reject(new Error("無法載入 " + src)); };
    document.head.appendChild(s);
  });
  scriptPromises.set(src, p);
  return p;
}

export async function loadPdfJs() {
  if (globalThis.pdfjsLib) return globalThis.pdfjsLib;
  await loadScript(PDFJS_URL);
  const lib = globalThis.pdfjsLib;
  if (!lib) throw new Error("PDF.js 載入失敗");
  lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  return lib;
}

export async function loadTesseract() {
  if (globalThis.Tesseract) return globalThis.Tesseract;
  await loadScript(TESSERACT_URL);
  if (!globalThis.Tesseract) throw new Error("Tesseract.js 載入失敗");
  return globalThis.Tesseract;
}

export async function sha256Hex(blob) {
  try {
    if (!globalThis.crypto || !crypto.subtle) return null;
    const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch (_) { return null; }
}

export function detectKind(file) {
  const type = (file && file.type) || "";
  const name = ((file && file.name) || "").toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|gif|bmp)$/.test(name)) return "image";
  return "unsupported";
}

export function citationFor(fileName, pageNumber) {
  return `「${fileName}」第 ${pageNumber} 頁`;
}

/** Build the evidence package sent to /api/legal/evidence. Pure function (tested in Node). */
export function buildEvidencePackage({ caseId = null, documents = [], consent = null } = {}) {
  return {
    schema: "aivault.ai-lawyer.evidence.v1-proposed",
    case_id: caseId,
    consent,
    documents: documents.map((d) => ({
      document_id: d.id,
      file: { name: d.meta.name, size: d.meta.size, mime_type: d.meta.type, last_modified: d.meta.lastModified, sha256: d.meta.sha256 },
      kind: d.kind,
      evidence_tier: d.evidenceTier || EVIDENCE_TIERS.DISPLAY_IMAGE,
      evidence_tier_label: EVIDENCE_TIER_LABELS[d.evidenceTier || EVIDENCE_TIERS.DISPLAY_IMAGE],
      confirmed_at: d.confirmedAt || null,
      page_count: d.pages.length,
      pages: d.pages.map((p) => ({
        page_number: p.pageNumber,
        text: p.text,
        source: p.source, // pdf-text | ocr | image-ocr | camera-ocr | empty
        confidence: p.confidence ?? null,
        citation: citationFor(d.meta.name, p.pageNumber),
        warnings: p.warnings || [],
      })),
    })),
    citations: documents.flatMap((d) => d.pages.map((p) => ({ document_id: d.id, page_number: p.pageNumber, citation: citationFor(d.meta.name, p.pageNumber) }))),
  };
}

let docSeq = 0;

export class DocumentOcrController {
  constructor(opts = {}) {
    this.api = opts.api || null;
    this.isConsentGranted = typeof opts.isConsentGranted === "function" ? opts.isConsentGranted : () => true;
    this.getCaseId = typeof opts.getCaseId === "function" ? opts.getCaseId : () => null;
    this.languages = opts.languages || "chi_tra+eng";
    this.minTextChars = opts.minTextChars ?? 20; // below this a PDF page is treated as scanned -> OCR
    this.renderScale = opts.renderScale ?? 2;
    this.maxPages = opts.maxPages ?? 50;
    this.documents = [];
    this.cameraStream = null;
    this.listeners = new Set();
    this._worker = null;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  _emit(type, detail = {}) { for (const fn of this.listeners) { try { fn({ type, ...detail }); } catch (_) { /* noop */ } } }

  _requireConsent() {
    if (!this.isConsentGranted()) {
      this._emit("consent-required", {});
      throw new Error("尚未同意機密告知，無法使用相機或上傳文件");
    }
  }

  /* ---------------- camera ---------------- */

  async startCamera(videoEl, { facingMode = "environment" } = {}) {
    this._requireConsent();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this._emit("camera-fallback", { reason: "getUserMedia unavailable" });
      return { ok: false, fallback: "file-input-capture" };
    }
    try {
      this.cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    } catch (err) {
      this._emit("camera-fallback", { reason: (err && err.name) || String(err) });
      return { ok: false, fallback: "file-input-capture", error: (err && err.name) || String(err) };
    }
    if (videoEl) {
      videoEl.setAttribute("playsinline", "");
      videoEl.muted = true;
      videoEl.srcObject = this.cameraStream;
      try { await videoEl.play(); } catch (_) { /* iOS may need gesture; stream still attached */ }
    }
    this._emit("camera-started", {});
    return { ok: true };
  }

  async captureFrame(videoEl) {
    this._requireConsent();
    if (!videoEl || !videoEl.videoWidth) throw new Error("相機尚未就緒");
    const canvas = document.createElement("canvas");
    canvas.width = videoEl.videoWidth;
    canvas.height = videoEl.videoHeight;
    canvas.getContext("2d").drawImage(videoEl, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    const name = `camera-${new Date().toISOString().replace(/[:.]/g, "-")}.jpg`;
    const file = typeof File === "function" ? new File([blob], name, { type: "image/jpeg" }) : Object.assign(blob, { name });
    return this.processFile(file, { source: "camera" });
  }

  stopCamera() {
    if (this.cameraStream) { this.cameraStream.getTracks().forEach((t) => t.stop()); this.cameraStream = null; }
    this._emit("camera-stopped", {});
  }

  /* ---------------- files ---------------- */

  async processFiles(fileList, opts = {}) {
    const out = [];
    for (const f of Array.from(fileList || [])) out.push(await this.processFile(f, opts));
    return out;
  }

  async processFile(file, { source = "upload" } = {}) {
    this._requireConsent();
    const kind = detectKind(file);
    if (kind === "unsupported") throw new Error(`不支援的檔案格式：${file.name || file.type}`);
    if (file.size > MAX_FILE_BYTES) throw new Error(`檔案過大（上限 ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB）：${file.name}`);
    const doc = {
      id: `doc-${Date.now().toString(36)}-${++docSeq}`,
      kind,
      source,
      meta: { name: file.name || "未命名", size: file.size, type: file.type || (kind === "pdf" ? "application/pdf" : "image/*"), lastModified: file.lastModified || null, sha256: await sha256Hex(file) },
      pages: [],
      status: "processing",
      // 3-tier evidence separation: raw upload/capture starts as DISPLAY_IMAGE (展示影像)
      evidenceTier: EVIDENCE_TIERS.DISPLAY_IMAGE,
      tierHistory: [{ from: null, to: EVIDENCE_TIERS.DISPLAY_IMAGE, at: new Date().toISOString(), by: "system" }],
      confirmedAt: null,
      previewUrl: null,
    };
    try { doc.previewUrl = URL.createObjectURL(file); } catch (_) { /* noop */ }
    this.documents.push(doc);
    this._emit("document-added", { document: doc });
    try {
      if (kind === "pdf") await this._processPdf(file, doc);
      else await this._processImage(file, doc, source);
      doc.status = "done";
      // OCR finished -> OCR_RESULT (OCR 辨識結果). Never auto-promoted to CONFIRMED_EVIDENCE.
      transitionEvidenceTier(doc, EVIDENCE_TIERS.OCR_RESULT);
    } catch (err) {
      doc.status = "error";
      doc.error = String(err && err.message || err);
    }
    this._emit("document-processed", { document: doc });
    return doc;
  }

  async _getOcrWorker() {
    if (this._worker) return this._worker;
    const T = await loadTesseract();
    this._emit("ocr-status", { message: "正在載入 OCR 引擎（首次需下載繁中＋英文模型）…" });
    this._worker = await T.createWorker(this.languages, 1, {
      logger: (m) => { if (m && m.status) this._emit("ocr-progress", { status: m.status, progress: m.progress }); },
    });
    return this._worker;
  }

  async _ocr(image, pageLabel) {
    try {
      const worker = await this._getOcrWorker();
      const { data } = await worker.recognize(image);
      return { text: (data && data.text ? data.text : "").trim(), confidence: data && typeof data.confidence === "number" ? Math.round(data.confidence) / 100 : null, warnings: [] };
    } catch (err) {
      return { text: "", confidence: null, warnings: [`OCR 失敗（${pageLabel}）：${String(err && err.message || err)}`] };
    }
  }

  async _processImage(file, doc, source) {
    this._emit("ocr-status", { message: `辨識影像：${doc.meta.name}` });
    let input = file;
    // Downscale very large photos to limit mobile memory.
    try {
      if (typeof createImageBitmap === "function") {
        const bmp = await createImageBitmap(file);
        const maxSide = 2200;
        const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
        if (scale < 1) {
          const c = document.createElement("canvas");
          c.width = Math.round(bmp.width * scale);
          c.height = Math.round(bmp.height * scale);
          c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
          input = c;
        }
        bmp.close && bmp.close();
      }
    } catch (_) { /* HEIC may not decode on non-Safari; pass original to OCR */ }
    const r = await this._ocr(input, doc.meta.name);
    doc.pages.push({ pageNumber: 1, text: r.text, source: r.text ? (source === "camera" ? "camera-ocr" : "image-ocr") : "empty", confidence: r.confidence, warnings: r.warnings });
  }

  async _processPdf(file, doc) {
    const pdfjs = await loadPdfJs();
    const data = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjs.getDocument({
      data,
      // CJK PDFs (common for Traditional Chinese contracts) need predefined CMaps to extract text.
      cMapUrl: `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/cmaps/`,
      cMapPacked: true,
    }).promise;
    const total = Math.min(pdf.numPages, this.maxPages);
    if (pdf.numPages > this.maxPages) doc.warning = `PDF 共 ${pdf.numPages} 頁，僅處理前 ${this.maxPages} 頁。`;
    for (let n = 1; n <= total; n++) {
      this._emit("ocr-status", { message: `處理 PDF 第 ${n}/${total} 頁` });
      const page = await pdf.getPage(n);
      let text = "";
      try {
        const tc = await page.getTextContent();
        text = tc.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : "")).join("").replace(/[ \t]+\n/g, "\n").trim();
      } catch (_) { text = ""; }
      if (text.replace(/\s/g, "").length >= this.minTextChars) {
        doc.pages.push({ pageNumber: n, text, source: "pdf-text", confidence: null, warnings: [] });
      } else {
        // scanned page -> render then OCR
        let r = { text: "", confidence: null, warnings: [] };
        try {
          const viewport = page.getViewport({ scale: this.renderScale });
          const canvas = document.createElement("canvas");
          canvas.width = Math.floor(viewport.width);
          canvas.height = Math.floor(viewport.height);
          await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
          r = await this._ocr(canvas, `第 ${n} 頁`);
          canvas.width = 0; canvas.height = 0; // release memory on mobile
        } catch (err) {
          r.warnings.push(`頁面轉圖失敗：${String(err && err.message || err)}`);
        }
        doc.pages.push({ pageNumber: n, text: r.text || text, source: r.text ? "ocr" : "empty", confidence: r.confidence, warnings: r.warnings });
      }
      page.cleanup && page.cleanup();
      this._emit("page-done", { document: doc, pageNumber: n });
    }
    pdf.destroy && pdf.destroy();
  }

  removeDocument(id) {
    const i = this.documents.findIndex((d) => d.id === id);
    if (i >= 0) {
      const [d] = this.documents.splice(i, 1);
      try { d.previewUrl && URL.revokeObjectURL(d.previewUrl); } catch (_) { /* noop */ }
      this._emit("document-removed", { id });
    }
  }

  /** User explicitly confirms an OCR draft as evidence after reviewing it. */
  confirmEvidence(id, { by = "user", reviewed = false } = {}) {
    const d = this.documents.find((x) => x.id === id);
    if (!d) throw new Error("找不到文件");
    if (d.status !== "done") throw new Error("文件尚未完成辨識，不能確認為證據");
    if (reviewed !== true) throw new Error("請先勾選「我已逐頁核對」才能確認為證據");
    transitionEvidenceTier(d, EVIDENCE_TIERS.CONFIRMED_EVIDENCE, { userConfirmed: true, by });
    this._emit("evidence-tier", { document: d, tier: d.evidenceTier });
    return d;
  }

  /** Revoke confirmation (e.g. user edits or finds OCR errors). */
  unconfirmEvidence(id) {
    const d = this.documents.find((x) => x.id === id);
    if (!d) throw new Error("找不到文件");
    transitionEvidenceTier(d, EVIDENCE_TIERS.OCR_RESULT, { by: "user" });
    this._emit("evidence-tier", { document: d, tier: d.evidenceTier });
    return d;
  }

  confirmedDocuments() {
    return this.documents.filter((d) => d.status === "done" && d.evidenceTier === EVIDENCE_TIERS.CONFIRMED_EVIDENCE);
  }

  /** Only CONFIRMED_EVIDENCE documents are packaged for submission / citation. */
  buildPackage(consent = null) {
    return buildEvidencePackage({ caseId: this.getCaseId(), documents: this.confirmedDocuments(), consent });
  }

  /** Send extracted pages to /api/legal/evidence for legal issue extraction. */
  async submitEvidence({ consent = null, signal = null } = {}) {
    this._requireConsent();
    if (!this.api) throw new Error("API client 未設定");
    const pkg = this.buildPackage(consent);
    if (!pkg.documents.length) throw new Error("尚無「已確認證據」。請先逐頁核對 OCR 辨識結果並按下「確認為證據」。");
    this._emit("evidence-submitting", { documents: pkg.documents.length });
    try {
      const res = await this.api.submitEvidence(pkg, { signal });
      this._emit("evidence-result", { result: res });
      return res;
    } catch (err) {
      this._emit("evidence-error", { error: err && err.toJSON ? err.toJSON() : { message: String(err) } });
      throw err;
    }
  }

  async dispose() {
    this.stopCamera();
    if (this._worker) { try { await this._worker.terminate(); } catch (_) { /* noop */ } this._worker = null; }
  }
}

export default { DocumentOcrController, buildEvidencePackage, citationFor, detectKind, loadPdfJs, loadTesseract };
