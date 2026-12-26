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

import {
  LEGAL_ROUTES, findRoute, assertPublicSearchSafe, ConfidentialityViolationError,
  modelExecutionStateFromResponse, describeModelExecutionState,
} from "../contracts/legal-contracts.js";

export const LEGAL_API_BASE = "/api/legal";

/** Transport modes: multiplexer (legal-research Edge Function with `route`) or direct (/api/legal/* REST). */
export const TRANSPORT_MODES = Object.freeze({ MULTIPLEXER: "multiplexer", DIRECT: "direct" });

/**
 * Default multiplexer endpoint path. No apikey / JWT is embedded here. If the Edge Function
 * gateway requires headers, the host page supplies them at call time via getAuthHeaders().
 */
export const DEFAULT_MULTIPLEXER_ENDPOINT = "/functions/v1/legal-research";

export const LEGAL_ENDPOINTS = Object.freeze({
  health: LEGAL_API_BASE + "/health",
  cases: LEGAL_API_BASE + "/cases",
  intake: LEGAL_API_BASE + "/intake",
  voiceSession: LEGAL_API_BASE + "/voice-session",
  evidence: LEGAL_API_BASE + "/evidence",
  // Steps 1-3: all 11 routes
  research: LEGAL_API_BASE + "/research",
  statutes: LEGAL_API_BASE + "/statutes",
  judgments: LEGAL_API_BASE + "/judgments",
  sentiment: LEGAL_API_BASE + "/sentiment",
  caseAnalysis: LEGAL_API_BASE + "/case-analysis",
  opponentAnalysis: LEGAL_API_BASE + "/opponent-analysis",
  strategy: LEGAL_API_BASE + "/strategy",
  documents: LEGAL_API_BASE + "/documents",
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

function isPublicSearchPath(p) {
  const str = String(p || "");
  const r = findRoute(str.split("?")[0]);
  if (r) return r.publicSearch;
  const m = str.match(/[?&]route=([a-z-]+)/i);
  if (m) { const rr = findRoute(m[1]); return !!(rr && rr.publicSearch); }
  return false;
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
    this.transport = opts.transport === TRANSPORT_MODES.DIRECT ? TRANSPORT_MODES.DIRECT : TRANSPORT_MODES.MULTIPLEXER;
    this.multiplexerEndpoint = opts.multiplexerEndpoint || DEFAULT_MULTIPLEXER_ENDPOINT;
    this.routePlacement = opts.routePlacement || "query+body";
    this.onConfidentialityBlock = typeof opts.onConfidentialityBlock === "function" ? opts.onConfidentialityBlock : null;
    this.onModelState = typeof opts.onModelState === "function" ? opts.onModelState : null;
    this.lastModelState = null;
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

  async request(path, { method = "GET", body = undefined, headers = {}, signal = null, timeoutMs = this.timeoutMs, formData = false, confidential = false, guardTarget = null } = {}) {
    if (!this.fetchImpl) throw new LegalApiError("fetch 不可用", { code: "NO_FETCH", endpoint: path });
    // Confidentiality guard (Ch. 3.2 / 8.4): never send confidential case data to public search.
    try {
      const target = guardTarget || path;
      if (formData && isPublicSearchPath(target)) assertPublicSearchSafe(target, { files: true }, { confidential: true });
      else assertPublicSearchSafe(target, formData ? null : body, { confidential });
    } catch (err) {
      if (err instanceof ConfidentialityViolationError && this.onConfidentialityBlock) {
        try { this.onConfidentialityBlock(err); } catch (_) { /* noop */ }
      }
      throw err;
    }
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
    // The multiplexer has no health route; probe the same transport the calls will use.
    const path = this.transport === TRANSPORT_MODES.DIRECT ? LEGAL_ENDPOINTS.health : this.multiplexerEndpoint;
    return this.request(path, { method: "GET", ...opts });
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
    return this.call(LEGAL_ROUTES.intake.route, { case_id: caseId, message: String(message), channel, lawyer_id: lawyerId, locale, context, consent }, { confidential: true, ...opts });
  }

  /**
   * Voice session turn. action: start | user_text | audio_chunk | interrupt | end.
   * Pass opts.signal so barge-in can abort the pending reply.
   */
  voiceSession({ action = "user_text", sessionId = null, caseId = null, lawyerId = null, locale = "zh-TW", transcript = null, audio = null, context = null, clientTs = Date.now() } = {}, opts = {}) {
    return this.call(LEGAL_ROUTES.voiceSession.route, { action, session_id: sessionId, case_id: caseId, lawyer_id: lawyerId, locale, transcript, audio, context, client_ts: clientTs }, { confidential: true, ...opts });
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
    return this.call(LEGAL_ROUTES.evidence.route, evidencePackage, { confidential: true, ...opts });
  }

  /** Optional multipart upload of the original file (backend contract TBD). */
  uploadEvidenceFile(file, { caseId = null, signal = null } = {}) {
    if (typeof FormData !== "function") return Promise.reject(new LegalApiError("FormData 不可用", { code: "UNSUPPORTED", endpoint: LEGAL_ENDPOINTS.evidence }));
    const fd = new FormData();
    fd.append("file", file, file && file.name ? file.name : "evidence");
    if (caseId) fd.append("case_id", caseId);
    const url = this.transport === TRANSPORT_MODES.DIRECT ? LEGAL_ENDPOINTS.evidence : this.multiplexerEndpoint + "?route=evidence";
    fd.append("route", "evidence");
    return this.request(url, { method: "POST", body: fd, formData: true, signal, timeoutMs: 120000, confidential: true, guardTarget: url });
  }
  setTransport(mode) {
    this.transport = mode === TRANSPORT_MODES.DIRECT ? TRANSPORT_MODES.DIRECT : TRANSPORT_MODES.MULTIPLEXER;
    return this.transport;
  }

  /** Resolve the URL + body for a route under the current transport. */
  resolveRoute(routeOrPath, { method = "POST", payload = {}, query = {} } = {}) {
    const route = findRoute(routeOrPath);
    if (!route) throw new LegalApiError("未知的 /api/legal 路由：" + routeOrPath, { code: "UNKNOWN_ROUTE", endpoint: String(routeOrPath) });
    if (this.transport === TRANSPORT_MODES.DIRECT) {
      const qs = new URLSearchParams(query).toString();
      return { route, url: route.path + (qs ? "?" + qs : ""), body: method === "GET" ? undefined : payload, guardTarget: route.path };
    }
    const params = new URLSearchParams(query);
    let body = payload;
    if (this.routePlacement !== "body") params.set("route", route.route);
    if (method !== "GET" && this.routePlacement !== "query") body = { route: route.route, ...(payload || {}) };
    const qs = params.toString();
    return { route, url: this.multiplexerEndpoint + (qs ? "?" + qs : ""), body: method === "GET" ? undefined : body, guardTarget: this.multiplexerEndpoint + "?route=" + route.route };
  }

  /**
   * Call any of the 11 /api/legal/* routes.
   * @param {string} routeOrPath e.g. "statutes" or "/api/legal/statutes"
   */
  async call(routeOrPath, payload = {}, opts = {}) {
    const method = opts.method || "POST";
    const r = this.resolveRoute(routeOrPath, { method, payload, query: opts.query || {} });
    const res = await this.request(r.url, {
      method,
      body: r.body,
      signal: opts.signal || null,
      timeoutMs: opts.timeoutMs ?? this.timeoutMs,
      confidential: !!opts.confidential,
      guardTarget: r.guardTarget,
    });
    const state = modelExecutionStateFromResponse(res);
    this.lastModelState = state;
    if (this.onModelState) { try { this.onModelState(describeModelExecutionState(state), { route: r.route.route, response: res }); } catch (_) { /* noop */ } }
    return res;
  }

  // Convenience wrappers
  research(payload, opts) { return this.call(LEGAL_ROUTES.research.route, payload, opts); }
  statutes(payload, opts) { return this.call(LEGAL_ROUTES.statutes.route, payload, opts); }
  judgments(payload, opts) { return this.call(LEGAL_ROUTES.judgments.route, payload, opts); }
  sentiment(payload, opts) { return this.call(LEGAL_ROUTES.sentiment.route, payload, opts); }
  caseAnalysis(payload, opts) { return this.call(LEGAL_ROUTES.caseAnalysis.route, payload, opts); }
  opponentAnalysis(payload, opts) { return this.call(LEGAL_ROUTES.opponentAnalysis.route, payload, opts); }
  strategy(payload, opts) { return this.call(LEGAL_ROUTES.strategy.route, payload, opts); }
  documents(payload, opts) { return this.call(LEGAL_ROUTES.documents.route, payload, opts); }

}

export function createLegalApiClient(opts) { return new LegalApiClient(opts); }

export default { LEGAL_API_BASE, LEGAL_ENDPOINTS, LegalApiError, LegalApiClient, createLegalApiClient };
