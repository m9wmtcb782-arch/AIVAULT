// Opt-in read-only network tools: fetch_public_url and github_read_base1.
// Both are disabled unless explicitly enabled. SSRF and Base 1 locks are fail-closed.
import dns from "node:dns/promises";
import net from "node:net";

export const MAX_BYTES = 256 * 1024;
export const MAX_TEXT = 4000;
export const MAX_REDIRECTS = 2;
export const FETCH_TIMEOUT_MS = 10000;
export const BASE1_REPO = "m9wmtcb782-arch/AIVAULT";
export const DEFAULT_GITHUB_API = "https://api.github.com";

const GITHUB_ACTIONS = Object.freeze({
  list_open_prs: "/repos/m9wmtcb782-arch/AIVAULT/pulls?state=open&per_page=20",
  list_open_issues: "/repos/m9wmtcb782-arch/AIVAULT/issues?state=open&per_page=20",
  get_repo_summary: "/repos/m9wmtcb782-arch/AIVAULT",
});

function ipv4Parts(ip) {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts;
}

export function isPrivateIp(ip) {
  const raw = String(ip ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  const v4 = ipv4Parts(raw);
  if (v4) {
    const [a, b] = v4;
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    return false;
  }
  if (net.isIP(raw) !== 6) return false;
  if (raw === "::1" || raw === "::") return true;
  const mapped = raw.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateIp(mapped[1]);
  const mappedHex = raw.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    return isPrivateIp([hi >> 8, hi & 255, lo >> 8, lo & 255].join("."));
  }
  const first = raw.split(":")[0];
  if (first.startsWith("fc") || first.startsWith("fd")) return true;
  if (/^fe[89ab]/.test(first)) return true;
  return false;
}

function hostnameBlocked(host) {
  const h = String(host ?? "").toLowerCase().replace(/\.$/, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.endsWith(".local") || h.endsWith(".internal")) return true;
  return false;
}

function isLoopbackHostName(host) {
  const h = String(host ?? "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

export async function checkPublicUrl(raw, { allowLoopbackForTest = false, lookup = dns.lookup } = {}) {
  let url;
  try { url = new URL(String(raw ?? "")); } catch { return { ok: false, code: "URL_INVALID" }; }
  const host = url.hostname;
  const loopbackTest = allowLoopbackForTest === true && isLoopbackHostName(host);
  if (url.protocol === "https:") {
    // ok
  } else if (url.protocol === "http:" && loopbackTest) {
    // test-only loopback mock
  } else {
    return { ok: false, code: "PROTOCOL_BLOCKED", protocol: url.protocol };
  }
  if (loopbackTest) return { ok: true, url };
  if (hostnameBlocked(host)) return { ok: false, code: "SSRF_BLOCKED" };
  const literal = host.replace(/^\[|\]$/g, "");
  if (net.isIP(literal)) {
    if (isPrivateIp(literal)) return { ok: false, code: "SSRF_BLOCKED" };
    return { ok: true, url };
  }
  try {
    const records = await lookup(literal, { all: true });
    const list = Array.isArray(records) ? records : [records];
    if (list.length === 0) return { ok: false, code: "DNS_FAILED" };
    if (list.some((r) => isPrivateIp(r.address))) return { ok: false, code: "SSRF_BLOCKED" };
  } catch {
    return { ok: false, code: "DNS_FAILED" };
  }
  return { ok: true, url };
}

export function htmlToText(html) {
  let text = String(html ?? "");
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ");
  text = text.replace(/<[^>]+>/g, " ");
  text = text.replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"');
  text = text.replace(/\s+/g, " ").trim();
  const truncated = text.length > MAX_TEXT;
  return { text: truncated ? text.slice(0, MAX_TEXT) : text, truncated };
}

async function readLimited(res, maxBytes) {
  if (!res.body || typeof res.body.getReader !== "function") {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return { ok: false, code: "RESPONSE_TOO_LARGE" };
    return { ok: true, text: buf.toString("utf8") };
  }
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      try { await reader.cancel(); } catch {}
      return { ok: false, code: "RESPONSE_TOO_LARGE" };
    }
    chunks.push(Buffer.from(value));
  }
  return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
}

export async function fetchPublicUrl(args = {}, options = {}) {
  if (options.enableWeb !== true) return { ok: false, code: "TOOL_DISABLED", tool: "fetch_public_url", networkAttempted: false };
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : FETCH_TIMEOUT_MS;
  const allowLoopbackForTest = options.allowLoopbackForTest === true;
  let current = String(args.url ?? "");
  let redirects = 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    while (true) {
      const guard = await checkPublicUrl(current, { allowLoopbackForTest, lookup: options.lookup });
      if (!guard.ok) return { ok: false, code: guard.code, tool: "fetch_public_url", url: String(args.url ?? "") };
      const res = await fetchImpl(guard.url.toString(), { method: "GET", redirect: "manual", signal: controller.signal });
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const location = res.headers.get("location");
        if (!location) return { ok: false, code: "REDIRECT_WITHOUT_LOCATION", status: res.status };
        redirects += 1;
        if (redirects > MAX_REDIRECTS) return { ok: false, code: "TOO_MANY_REDIRECTS" };
        current = new URL(location, guard.url).toString();
        continue;
      }
      const body = await readLimited(res, MAX_BYTES);
      if (!body.ok) return { ok: false, code: body.code, status: res.status };
      const extracted = htmlToText(body.text);
      return {
        ok: res.ok,
        code: res.ok ? "OK" : "HTTP_ERROR",
        url: String(args.url ?? ""),
        finalUrl: guard.url.toString(),
        status: res.status,
        text: extracted.text,
        truncated: extracted.truncated,
      };
    }
  } catch (err) {
    const aborted = err?.name === "AbortError" || controller.signal.aborted;
    return { ok: false, code: aborted ? "FETCH_TIMEOUT" : "FETCH_FAILED", tool: "fetch_public_url" };
  } finally {
    clearTimeout(timer);
  }
}

function apiBaseAllowed(apiBaseUrl, allowLoopbackForTest) {
  let url;
  try { url = new URL(apiBaseUrl); } catch { return false; }
  if (url.origin === DEFAULT_GITHUB_API) return true;
  if (allowLoopbackForTest === true && url.protocol === "http:" && isLoopbackHostName(url.hostname)) return true;
  return false;
}

export async function githubReadBase1(args = {}, options = {}) {
  if (options.enableGithubRead !== true) return { ok: false, code: "TOOL_DISABLED", tool: "github_read_base1", networkAttempted: false };
  const repo = args.repo == null || args.repo === "" ? BASE1_REPO : String(args.repo);
  if (repo !== BASE1_REPO) return { ok: false, code: "REPO_FORBIDDEN", tool: "github_read_base1", networkAttempted: false };
  const action = String(args.action ?? "");
  const suffix = GITHUB_ACTIONS[action];
  if (!suffix) return { ok: false, code: "ACTION_NOT_ALLOWED", tool: "github_read_base1", networkAttempted: false };
  const apiBaseUrl = options.apiBaseUrl ?? DEFAULT_GITHUB_API;
  if (!apiBaseAllowed(apiBaseUrl, options.allowLoopbackForTest === true)) {
    return { ok: false, code: "API_BASE_FORBIDDEN", tool: "github_read_base1", networkAttempted: false };
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const target = apiBaseUrl.replace(/\/$/, "") + suffix;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(target, {
      method: "GET",
      headers: { accept: "application/vnd.github+json", "user-agent": "darkstar-claw-gateway" },
      redirect: "manual",
      signal: controller.signal,
    });
    const body = await readLimited(res, MAX_BYTES);
    if (!body.ok) return { ok: false, code: body.code, status: res.status };
    let data = null;
    try { data = JSON.parse(body.text); } catch { data = null; }
    return { ok: res.ok, code: res.ok ? "OK" : "GITHUB_HTTP_ERROR", action, repo: BASE1_REPO, status: res.status, data };
  } catch (err) {
    const aborted = err?.name === "AbortError" || controller.signal.aborted;
    return { ok: false, code: aborted ? "GITHUB_TIMEOUT" : "GITHUB_UNAVAILABLE" };
  } finally {
    clearTimeout(timer);
  }
}
