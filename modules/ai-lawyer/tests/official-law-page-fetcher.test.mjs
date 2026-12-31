import test from "node:test";
import assert from "node:assert/strict";
import { fetchOfficialLawPage } from "../backend/official-law-page-fetcher.mjs";

function response({
  status = 200,
  url = "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
  contentType = "text/html; charset=utf-8",
  body = "<html><body>法規名稱：民法</body></html>",
  contentLength,
} = {}) {
  return {
    status,
    url,
    headers: {
      get(name) {
        if (name.toLowerCase() === "content-type") return contentType;
        if (name.toLowerCase() === "content-length") return contentLength ?? null;
        return null;
      },
    },
    async text() { return body; },
  };
}

test("rejects arbitrary or malformed PCode before network access", async () => {
  let called = false;
  const result = await fetchOfficialLawPage("https://evil.example", {
    fetchImpl: async () => { called = true; return response(); },
  });
  assert.equal(result.error, "INVALID_PCODE");
  assert.equal(called, false);
});

test("constructs a fixed official URL and sends no cookies or caller credentials", async () => {
  let observed;
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async (url, options) => {
      observed = { url, options };
      return response();
    },
    now: () => "2026-12-31T00:00:00.000Z",
  });
  assert.equal(result.ok, true);
  assert.equal(observed.url, "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001");
  assert.equal(observed.options.method, "GET");
  assert.equal(observed.options.redirect, "error");
  assert.equal(observed.options.credentials, "omit");
  assert.equal("Cookie" in observed.options.headers, false);
  assert.equal("Authorization" in observed.options.headers, false);
  assert.equal(result.parsed, false);
  assert.equal(result.retrievedAt, "2026-12-31T00:00:00.000Z");
});

test("rejects a final URL outside the official host and path", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => response({ url: "https://evil.example/steal" }),
  });
  assert.equal(result.error, "UNTRUSTED_FINAL_URL");
});

test("rejects non-HTML responses", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => response({ contentType: "application/json" }),
  });
  assert.equal(result.error, "UNEXPECTED_CONTENT_TYPE");
});

test("rejects non-200 status", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => response({ status: 503 }),
  });
  assert.equal(result.error, "HTTP_STATUS_NOT_OK");
});

test("rejects oversized declared response before reading body", async () => {
  let read = false;
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => ({
      ...response(),
      headers: { get(name) {
        if (name.toLowerCase() === "content-type") return "text/html";
        if (name.toLowerCase() === "content-length") return String(3 * 1024 * 1024);
        return null;
      } },
      async text() { read = true; return "large"; },
    }),
  });
  assert.equal(result.error, "RESPONSE_TOO_LARGE");
  assert.equal(read, false);
});

test("rejects oversized body when content length is absent", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    maxBytes: 1024,
    fetchImpl: async () => response({ contentLength: null, body: "x".repeat(2048) }),
  });
  assert.equal(result.error, "RESPONSE_TOO_LARGE");
});

test("reports network failures without exposing error details", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => { throw new Error("private network detail"); },
  });
  assert.equal(result.error, "NETWORK_ERROR");
  assert.equal("details" in result, false);
});

test("rejects unsafe timeout and size settings", async () => {
  const timeout = await fetchOfficialLawPage("B0000001", { timeoutMs: 10 });
  const size = await fetchOfficialLawPage("B0000001", { maxBytes: 99999999 });
  assert.equal(timeout.error, "INVALID_TIMEOUT");
  assert.equal(size.error, "INVALID_SIZE_LIMIT");
});


test("rejects a same-host response URL targeting a different PCode", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    fetchImpl: async () => response({
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=C0000001",
    }),
  });
  assert.equal(result.error, "UNTRUSTED_FINAL_URL");
});

test("maps an aborted request to a timeout result", async () => {
  const result = await fetchOfficialLawPage("B0000001", {
    timeoutMs: 100,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    }),
  });
  assert.equal(result.error, "REQUEST_TIMEOUT");
});
