/**
 * AIVAULT AI Lawyer — unified frontend client for /api/legal/* (Bot 04, Phase 1).
 *
 * - Covers: /api/legal/voice-session, /api/legal/intake, /api/legal/evidence,
 *   /api/legal/health, /api/legal/cases.
 * - Every request supports AbortController (used by barge-in / 插話中斷).
 * - Structured errors (LegalApiError) with code + status + retryable flag.
 * - ZERO hardcoded secrets: no API key, JWT, anon key or service key lives here.
 *   If the host page has an authenticated Supabase session, it may inject a
 *   getAuthHeaders() callback that returns headers at call time.
 * - The backend contract is not yet published by the backend bots; request /
 *   response shapes below are the PROVISIONAL Bot 04 proposal (see docs).
 */

export const LEGAL_API_BASE = "/api/legal";

export const LEGAL_ENDPOINTS = Object.freeze({
  health: LEGAL_API_BASE + "/health",
  cases: LEGAL_API_BASE + "/cases",
  intake: LEGAL_API_BASE + "/intake",
  voiceSession: LEGAL_API_BASE + "/voice-session",
  evidence: LEGAL_API_BASE + "/evidence",
});

export class LegalApiError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = "LegalApiError";
    this.code = info.code || "UNKNOWN";
    this.status = info.status ?? 0;
    this.endpoint = info.endpoint || null;
    this.retryable = !!info.retryable;
    this.details = info.details ?? null;
    this.aborted = this.code === "ABORTED";
  }
  toJSON() {
    return { name: this.name, message: this.message, code: this.code, status: this.status, endpoint: this.endpoint, retryable: this.retryable };
  }
}

function joinUrl(base, path) {
  if (!base) return path;
  return String(base).replace(/\/+$/, "") + path;
}

function isAbort(err) {
  return !!err && (err.name === "AbortError" || err.code === 20);
}

async function readBody(res) {
  const ct = (res.headers && typeof res.headers.get === "function" && res.headers.get("content-type")) || "";
  if (ct.includes("application/json")) {
    try { return await res.json(); } catch (_) { return null; }
  }
  try {
    const text = await res.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch (_) { return { text }; }
  } catch (_) { return null; }
}

export class LegalApiClient {
  /**
   * @param {object} [opts]
   * @param {string} [opts.baseUrl] optional origin prefix (default same-origin "")
   * @param {function} [opts.fetchImpl] injectable fetch (tests)
   * @param {function} [opts.getAuthHeaders] async () => headers supplied by host session; never stored here
   * @param {number} [opts.timeoutMs]
   */
  constructor(opts = {}) {
    this.baseUrl = opts.baseUrl || "";
    this.fetchImpl = opts.fetchImpl || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    this.getAuthHeaders = typeof opts.getAuthHeaders === "function" ? opts.getAuthHeaders : null;
    this.timeoutMs = opts.timeoutMs ?? 30000;
    this.credentials = opts.credentials || "same-origin";
    this._inflight = new Set();
  }

  /** Abort every in-flight request (barge-in, page unload, consent revoked). */
  abortAll(reason = "abort-all") {
    for (const c of this._inflight) { try { c.abort(reason); } catch (_) { /* noop */ } }
    this._inflight.clear();
  }

  get inflightCount() { return this._inflight.size; }

  async request(path, { method = "GET", body = undefined, headers = {}, signal = null, timeoutMs = this.timeoutMs, formData = false } = {}) {
    if (!this.fetchImpl) throw new LegalApiError("fetch 不可用", { code: "NO_FETCH", endpoint: path });
    const url = joinUrl(this.baseUrl, path);
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = () => { try { controller.abort(signal && signal.reason); } catch (_) { controller.abort(); } };
    if (signal) {
      if (signal.aborted) onExternalAbort();
      else signal.addEventListener("abort", onExternalAbort, { once: true });
    }
    const timer = timeoutMs > 0 ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    this._inflight.add(controller);

    const h = { Accept: "application/json", ...headers };
    if (this.getAuthHeaders) {
      try { Object.assign(h, (await this.getAuthHeaders()) || {}); } catch (_) { /* unauthenticated is allowed */ }
    }
    let payload = body;
    if (body !== undefined && !formData) {
      h["Content-Type"] = "application/json";
      payload = typeof body === "string" ? body : JSON.stringify(body);
    }

    let res;
    try {
      res = await this.fetchImpl(url, { method, headers: h, body: payload, signal: controller.signal, credentials: this.credentials });
    } catch (err) {
      if (timedOut) throw new LegalApiError("請求逾時", { code: "TIMEOUT", endpoint: path, retryable: true });
      if (isAbort(err) || controller.signal.aborted) throw new LegalApiError("請求已中止", { code: "ABORTED", endpoint: path });
      throw new LegalApiError("無法連線至法律 API（後端可能尚未部署）", { code: "NETWORK", endpoint: path, retryable: true, details: String((err && err.message) || err) });
    } finally {
      if (timer) clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onExternalAbort);
      this._inflight.delete(controller);
    }

    const data = await readBody(res);
    if (!res.ok) {
      const status = res.status;
      const code = status === 404 ? "NOT_FOUND" : status === 401 || status === 403 ? "UNAUTHORIZED" : status === 413 ? "PAYLOAD_TOO_LARGE" : status === 429 ? "RATE_LIMITED" : status >= 500 ? "SERVER_ERROR" : "HTTP_ERROR";
      const raw = data && (data.error?.message || data.error || data.message);
      const msg = raw || ("HTTP " + status);
      throw new LegalApiError(typeof msg === "string" ? msg : JSON.stringify(msg), { code, status, endpoint: path, retryable: status === 429 || status >= 500, details: data });
    }
    return data;
  }

  health(opts = {}) {
    return this.request(LEGAL_ENDPOINTS.health, { method: "GET", ...opts });
  }

  listCases(opts = {}) {
    return this.request(LEGAL_ENDPOINTS.cases, { method: "GET", ...opts });
  }

  getCase(caseId, opts = {}) {
    if (!caseId) return Promise.reject(new LegalApiError("缺少 caseId", { code: "BAD_REQUEST", endpoint: LEGAL_ENDPOINTS.cases }));
    return this.request(LEGAL_ENDPOINTS.cases + "/" + encodeURIComponent(caseId), { method: "GET", ...opts });
  }

  /** Case intake: create/continue a case with the party's statement. */
  intake({ caseId = null, message, channel = "text", lawyerId = null, locale = "zh-TW", context = null, consent = null } = {}, opts = {}) {
    if (!message || !String(message).trim()) return Promise.reject(new LegalApiError("intake 需要 message", { code: "BAD_REQUEST", endpoint: LEGAL_ENDPOINTS.intake }));
    return this.request(LEGAL_ENDPOINTS.intake, {
      method: "POST",
      body: { case_id: caseId, message: String(message), channel, lawyer_id: lawyerId, locale, context, consent },
      ...opts,
    });
  }

  /**
   * Voice session turn. action: start | user_text | audio_chunk | interrupt | end.
   * Pass opts.signal so barge-in can abort the pending reply.
   */
  voiceSession({ action = "user_text", sessionId = null, caseId = null, lawyerId = null, locale = "zh-TW", transcript = null, audio = null, context = null, clientTs = Date.now() } = {}, opts = {}) {
    return this.request(LEGAL_ENDPOINTS.voiceSession, {
      method: "POST",
      body: { action, session_id: sessionId, case_id: caseId, lawyer_id: lawyerId, locale, transcript, audio, context, client_ts: clientTs },
      ...opts,
    });
  }

  /**
   * Evidence submission for legal-issue extraction.
   * Keeps original file metadata + per-page text + page numbers so citations survive.
   */
  submitEvidence(evidencePackage, opts = {}) {
    const hasDocs = evidencePackage && Array.isArray(evidencePackage.documents) && evidencePackage.documents.length > 0;
    if (!evidencePackage || !(Array.isArray(evidencePackage.pages) || hasDocs)) {
      return Promise.reject(new LegalApiError("evidence 需要 documents 或 pages 陣列", { code: "BAD_REQUEST", endpoint: LEGAL_ENDPOINTS.evidence }));
    }
    return this.request(LEGAL_ENDPOINTS.evidence, { method: "POST", body: evidencePackage, ...opts });
  }

  /** Optional multipart upload of the original file (backend contract TBD). */
  uploadEvidenceFile(file, { caseId = null, signal = null } = {}) {
    if (typeof FormData !== "function") return Promise.reject(new LegalApiError("FormData 不可用", { code: "UNSUPPORTED", endpoint: LEGAL_ENDPOINTS.evidence }));
    const fd = new FormData();
    fd.append("file", file, file && file.name ? file.name : "evidence");
    if (caseId) fd.append("case_id", caseId);
    return this.request(LEGAL_ENDPOINTS.evidence, { method: "POST", body: fd, formData: true, signal, timeoutMs: 120000 });
  }
}

export function createLegalApiClient(opts) { return new LegalApiClient(opts); }

export default { LEGAL_API_BASE, LEGAL_ENDPOINTS, LegalApiError, LegalApiClient, createLegalApiClient };
