/**
 * Bounded fetcher for a single official Taiwan law page.
 * Accepts only a PCode, constructs a fixed HTTPS URL, rejects redirects,
 * limits response size and duration, and never forwards caller credentials.
 */
import { buildOfficialLawPageUrl } from "./official-source-registry.mjs";

export const OFFICIAL_LAW_PAGE_FETCHER_VERSION = "tw-law-page-fetcher.v1";

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 8000;
const OFFICIAL_HOST = "law.moj.gov.tw";

function failure(error, extra = {}) {
  return { ok: false, sourceId: "taiwan_law_portal_page", error, ...extra };
}

async function readBoundedBody(response, maxBytes) {
  const declaredLength = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    return { ok: false, error: "RESPONSE_TOO_LARGE" };
  }

  if (!response.body?.getReader) {
    const text = await response.text();
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > maxBytes) return { ok: false, error: "RESPONSE_TOO_LARGE" };
    return { ok: true, text };
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return { ok: false, error: "RESPONSE_TOO_LARGE" };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock?.();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder("utf-8", { fatal: false }).decode(merged) };
}

export async function fetchOfficialLawPage(pcode, {
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = MAX_RESPONSE_BYTES,
  now = () => new Date().toISOString(),
} = {}) {
  const url = buildOfficialLawPageUrl(pcode);
  if (!url) return failure("INVALID_PCODE");
  if (typeof fetchImpl !== "function") return failure("FETCH_UNAVAILABLE");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 30000) {
    return failure("INVALID_TIMEOUT");
  }
  if (!Number.isInteger(maxBytes) || maxBytes < 1024 || maxBytes > MAX_RESPONSE_BYTES) {
    return failure("INVALID_SIZE_LIMIT");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const finish = result => {
    clearTimeout(timer);
    return result;
  };

  let response;
  try {
    response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      credentials: "omit",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "zh-TW,zh;q=0.9",
      },
      signal: controller.signal,
    });
  } catch (error) {
    return finish(failure(error?.name === "AbortError" ? "REQUEST_TIMEOUT" : "NETWORK_ERROR"));
  }

  if (!response.url) return finish(failure("MISSING_FINAL_URL"));
  {
    let finalUrl;
    try { finalUrl = new URL(response.url); } catch { return finish(failure("UNTRUSTED_FINAL_URL")); }
    if (finalUrl.protocol !== "https:" || finalUrl.hostname !== OFFICIAL_HOST ||
        finalUrl.pathname !== "/LawClass/LawAll.aspx" ||
        finalUrl.searchParams.get("pcode") !== pcode ||
        [...finalUrl.searchParams.keys()].some(key => key.toLowerCase() !== "pcode")) {
      return finish(failure("UNTRUSTED_FINAL_URL"));
    }
  }
  if (response.status !== 200) return finish(failure("HTTP_STATUS_NOT_OK", { status: response.status }));

  const contentType = response.headers?.get?.("content-type") || "";
  if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
    return finish(failure("UNEXPECTED_CONTENT_TYPE", { contentType }));
  }

  let body;
  try {
    body = await readBoundedBody(response, maxBytes);
  } catch (error) {
    return finish(failure(error?.name === "AbortError" ? "REQUEST_TIMEOUT" : "BODY_READ_FAILED"));
  }
  if (!body.ok) return finish(failure(body.error));
  if (!body.text.trim()) return finish(failure("EMPTY_RESPONSE"));

  return finish({
    ok: true,
    sourceId: "taiwan_law_portal_page",
    fetcherVersion: OFFICIAL_LAW_PAGE_FETCHER_VERSION,
    pcode,
    url,
    retrievedAt: now(),
    contentType,
    byteLength: new TextEncoder().encode(body.text).byteLength,
    html: body.text,
    parsed: false,
    note: "僅取得官方 HTML；尚未執行 DOM／文字擷取，亦未判斷法規效力。",
  });
}
