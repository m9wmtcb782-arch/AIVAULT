// Read-only IMAP4rev1 scanner for Dark Star mail shield.
import tls from "node:tls";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runImapShieldScan, redactSecrets } from "./imap-shield-bridge.mjs";

export const IMAP_PROVIDERS = Object.freeze({
  gmail: Object.freeze({ host: "imap.gmail.com", port: 993 }),
  outlook: Object.freeze({ host: "outlook.office365.com", port: 993 }),
  hotmail: Object.freeze({ host: "outlook.office365.com", port: 993 }),
});

const MAX_RESPONSE_BYTES = 50 * 1024 * 1024;

function decodeCharset(buffer, charset = "utf-8") {
  try {
    return new TextDecoder(String(charset || "utf-8").trim().toLowerCase()).decode(buffer);
  } catch {
    return buffer.toString("utf8");
  }
}

function decodeQuotedPrintable(text, header = false) {
  let input = String(text).replace(/=\r?\n/g, "");
  if (header) input = input.replace(/_/g, " ");
  const bytes = [];
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === "=" && /^[0-9a-f]{2}$/i.test(input.slice(i + 1, i + 3))) {
      bytes.push(parseInt(input.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const code = input.charCodeAt(i);
      if (code <= 255) bytes.push(code);
      else bytes.push(...Buffer.from(input[i], "utf8"));
    }
  }
  return Buffer.from(bytes);
}

export function decodeMimeWords(value) {
  const text = String(value ?? "");
  const joined = text.replace(/(\?=)\s+(=\?[^?\s]+\?[bBqQ]\?)/g, "$1$2");
  return joined.replace(/=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, charset, encoding, data) => {
    try {
      const buffer = encoding.toUpperCase() === "B"
        ? Buffer.from(data, "base64")
        : decodeQuotedPrintable(data, true);
      return decodeCharset(buffer, charset.split("*")[0]);
    } catch {
      return whole;
    }
  });
}

function splitEntity(buffer) {
  const text = buffer.toString("latin1");
  const match = /\r?\n\r?\n/.exec(text);
  if (!match) return { headers: parseHeaders(text), body: Buffer.alloc(0) };
  return {
    headers: parseHeaders(text.slice(0, match.index)),
    body: buffer.subarray(match.index + match[0].length),
  };
}

function parseHeaders(text) {
  const headers = new Map();
  const unfolded = text.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (!headers.has(name)) headers.set(name, []);
    headers.get(name).push(value);
  }
  return headers;
}

function first(headers, name) {
  return headers.get(name)?.[0] || "";
}

function headerUtf8(value) {
  return Buffer.from(value, "latin1").toString("utf8");
}

function decodedHeader(headers, name) {
  return decodeMimeWords(headerUtf8(first(headers, name)));
}

function splitParameters(value) {
  const parts = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "\\" && quoted && i + 1 < value.length) {
      current += ch + value[i + 1];
      i += 1;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === ";" && !quoted) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts;
}

function parseContentHeader(value) {
  const parts = splitParameters(String(value || ""));
  const type = (parts.shift() || "").trim().toLowerCase();
  const params = new Map();
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1).replace(/\\(["\\])/g, "$1");
    }
    params.set(key, val);
  }
  return { type, params };
}

function percentBytes(value) {
  const bytes = [];
  for (let i = 0; i < value.length; i += 1) {
    if (value[i] === "%" && /^[0-9a-f]{2}$/i.test(value.slice(i + 1, i + 3))) {
      bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(value.charCodeAt(i) & 255);
    }
  }
  return bytes;
}

function parameter(parsed, name) {
  const extended = parsed.params.get(name + "*");
  if (extended !== undefined) {
    const match = /^([^']*)'[^']*'(.*)$/s.exec(extended);
    if (match) return decodeCharset(Buffer.from(percentBytes(match[2])), match[1] || "utf-8");
    return decodeCharset(Buffer.from(percentBytes(extended)), "utf-8");
  }
  const segments = [];
  for (const [key, value] of parsed.params) {
    const match = new RegExp("^" + name + "\\*(\\d+)(\\*)?$").exec(key);
    if (match) segments.push({ index: Number(match[1]), encoded: Boolean(match[2]), value });
  }
  if (segments.length) {
    segments.sort((a, b) => a.index - b.index);
    let charset = "utf-8";
    const bytes = [];
    for (const segment of segments) {
      let value = segment.value;
      if (segment.encoded) {
        if (segment.index === 0) {
          const match = /^([^']*)'[^']*'(.*)$/s.exec(value);
          if (match) {
            charset = match[1] || "utf-8";
            value = match[2];
          }
        }
        bytes.push(...percentBytes(value));
      } else {
        bytes.push(...Buffer.from(value, "latin1"));
      }
    }
    return decodeCharset(Buffer.from(bytes), charset);
  }
  const plain = parsed.params.get(name);
  return plain === undefined ? "" : decodeMimeWords(headerUtf8(plain));
}

function transferDecode(body, encoding) {
  const enc = String(encoding || "").trim().toLowerCase();
  if (enc === "base64") return Buffer.from(body.toString("latin1").replace(/\s+/g, ""), "base64");
  if (enc === "quoted-printable") return decodeQuotedPrintable(body.toString("latin1"));
  return body;
}

function splitMultipart(body, boundary) {
  const text = body.toString("latin1");
  const delimiter = "--" + boundary;
  const parts = [];
  let start = -1;
  let offset = 0;
  while (offset <= text.length) {
    let end = text.indexOf("\n", offset);
    if (end < 0) end = text.length;
    let line = text.slice(offset, end);
    if (line.endsWith("\r")) line = line.slice(0, -1);
    const trimmed = line.replace(/[ \t]+$/, "");
    if (trimmed === delimiter || trimmed === delimiter + "--") {
      if (start >= 0) {
        let partEnd = offset;
        if (partEnd > start && text[partEnd - 1] === "\n") partEnd -= 1;
        if (partEnd > start && text[partEnd - 1] === "\r") partEnd -= 1;
        parts.push(body.subarray(start, Math.max(start, partEnd)));
      }
      if (trimmed === delimiter + "--") {
        start = -1;
        break;
      }
      start = Math.min(text.length, end + 1);
    }
    if (end === text.length) break;
    offset = end + 1;
  }
  if (start >= 0 && start < text.length) parts.push(body.subarray(start));
  return parts;
}

function decodeAddressHeader(headers, name) {
  const raw = headerUtf8(first(headers, name));
  // Decode only the display portion so an encoded name cannot replace the mailbox.
  const angle = raw.lastIndexOf("<");
  if (angle >= 0 && raw.trim().endsWith(">")) {
    const display = decodeMimeWords(raw.slice(0, angle)).replace(/[<>\r\n]/g, " ").trim();
    const address = raw.slice(angle).trim();
    return (display ? display + " " : "") + address;
  }
  return decodeMimeWords(raw).trim();
}

export function parseRawRfc822ForShield(raw, metadata = {}) {
  const buffer = Buffer.isBuffer(raw) ? raw : raw instanceof Uint8Array ? Buffer.from(raw) : Buffer.from(String(raw ?? ""), "utf8");
  const root = splitEntity(buffer);
  const texts = [];
  const htmls = [];
  const attachments = [];
  let partCount = 0;

  function walk(entity, depth) {
    partCount += 1;
    if (depth > 20 || partCount > 500) return;
    const { headers, body } = entity;
    const contentType = parseContentHeader(first(headers, "content-type") || "text/plain");
    const disposition = parseContentHeader(first(headers, "content-disposition"));
    const filename = parameter(disposition, "filename") || parameter(contentType, "name");
    const encoding = first(headers, "content-transfer-encoding");

    if (filename) attachments.push(filename);

    if (contentType.type.startsWith("multipart/")) {
      const boundary = contentType.params.get("boundary");
      if (boundary) {
        for (const part of splitMultipart(body, boundary)) walk(splitEntity(part), depth + 1);
      }
      return;
    }

    if (contentType.type === "message/rfc822") {
      const nested = splitEntity(transferDecode(body, encoding));
      walk(nested, depth + 1);
      return;
    }

    if (filename || disposition.type === "attachment") return;

    if (contentType.type === "text/plain" || contentType.type === "text/html") {
      const charset = contentType.params.get("charset") || "utf-8";
      const decoded = decodeCharset(transferDecode(body, encoding), charset);
      if (contentType.type === "text/html") htmls.push(decoded);
      else texts.push(decoded);
    }
  }

  walk(root, 0);
  const flags = Array.isArray(metadata.flags) || metadata.flags instanceof Set ? [...metadata.flags].map(String) : [];
  const result = {
    uid: metadata.uid ?? null,
    messageId: decodedHeader(root.headers, "message-id").trim(),
    from: decodeAddressHeader(root.headers, "from"),
    replyTo: decodeAddressHeader(root.headers, "reply-to"),
    subject: decodedHeader(root.headers, "subject"),
    date: decodedHeader(root.headers, "date"),
    body: texts.join("\n"),
    authenticationResults: (root.headers.get("authentication-results") || []).map(headerUtf8).join("; "),
    attachments,
    flags,
  };
  if (htmls.length) result.html = htmls.join("\n");
  return result;
}

export function resolveImapConfig(config = {}, env = {}) {
  const provider = String(config.provider || env.DARKSTAR_IMAP_PROVIDER || "gmail").trim().toLowerCase();
  if (!["gmail", "outlook", "hotmail", "custom"].includes(provider)) {
    throw new Error("不支援的 IMAP 服務類型");
  }
  const preset = IMAP_PROVIDERS[provider];
  const host = String(config.host || env.DARKSTAR_IMAP_HOST || preset?.host || "").trim();
  const port = Number(config.port || env.DARKSTAR_IMAP_PORT || preset?.port || 993);
  if (!host) throw new Error("缺少 IMAP 主機設定 DARKSTAR_IMAP_HOST");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("IMAP 連接埠無效");
  return { provider, host, port };
}

function clampMessages(value) {
  if (value === undefined || value === null || value === "") return 20;
  const n = Number(value);
  if (!Number.isFinite(n)) throw new Error("--max-messages 必須是數字");
  return Math.max(1, Math.min(100, Math.trunc(n)));
}

function normalizePassword(value) {
  const original = String(value ?? "");
  const compact = original.replace(/\s+/g, "");
  return /^[A-Za-z0-9]{16}$/.test(compact) ? compact : original;
}

function quoted(value) {
  const text = String(value ?? "");
  if (/[\r\n\0]/.test(text)) throw new Error("IMAP 登入資料含有無效字元");
  return '"' + text.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

export function createReadOnlyImapClient(config = {}, dependencies = {}) {
  const settings = resolveImapConfig(config);
  const timeoutMs = Number(config.timeoutMs) > 0 ? Number(config.timeoutMs) : 15000;
  const socketFactory = dependencies.socketFactory || ((options) => tls.connect(options));
  let socket = null;
  let buffer = Buffer.alloc(0);
  let responses = [];
  let waiter = null;
  let failure = null;
  let sequence = 0;
  let destroyed = false;

  function fail(error) {
    if (!failure) failure = error;
    if (waiter) {
      const current = waiter;
      waiter = null;
      current.reject(failure);
    }
  }

  function destroy() {
    destroyed = true;
    if (socket) {
      try { socket.destroy(); } catch { /* Socket is already closed. */ }
    }
    buffer = Buffer.alloc(0);
  }

  // Extract complete IMAP responses, treating literals as opaque byte sequences.
  function extractResponses() {
    while (buffer.length) {
      let pos = 0;
      let metadata = "";
      const literals = [];
      let complete = false;
      while (true) {
        const newline = buffer.indexOf(10, pos);
        if (newline < 0) break;
        let line = buffer.subarray(pos, newline).toString("latin1");
        if (line.endsWith("\r")) line = line.slice(0, -1);
        pos = newline + 1;
        const literal = /\{(\d+)\+?\}$/.exec(line);
        if (literal) {
          const size = Number(literal[1]);
          if (!Number.isSafeInteger(size) || size > MAX_RESPONSE_BYTES) {
            fail(new Error("IMAP 回應超過大小限制"));
            destroy();
            return;
          }
          if (buffer.length < pos + size) break;
          literals.push(Buffer.from(buffer.subarray(pos, pos + size)));
          metadata += line.slice(0, literal.index) + " ";
          pos += size;
          continue;
        }
        metadata += line;
        complete = true;
        break;
      }
      if (!complete) {
        if (buffer.length > MAX_RESPONSE_BYTES) {
          fail(new Error("IMAP 回應超過大小限制"));
          destroy();
        }
        return;
      }
      buffer = buffer.subarray(pos);
      const response = { metadata, literals };
      if (waiter && waiter.match(response)) {
        const current = waiter;
        waiter = null;
        current.resolve(response);
      } else {
        responses.push(response);
      }
    }
  }

  function onData(chunk) {
    if (destroyed) return;
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    extractResponses();
  }

  function waitFor(match, timeoutMessage = "IMAP 指令逾時") {
    const index = responses.findIndex(match);
    if (index >= 0) return Promise.resolve(responses.splice(index, 1)[0]);
    if (failure) return Promise.reject(failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (waiter) waiter = null;
        const error = new Error(timeoutMessage);
        failure = error;
        destroy();
        reject(error);
      }, timeoutMs);
      waiter = {
        match,
        resolve(value) { clearTimeout(timer); resolve(value); },
        reject(error) { clearTimeout(timer); reject(error); },
      };
    });
  }

  function write(data) {
    if (!socket || destroyed) throw new Error("IMAP 連線已關閉");
    socket.write(data);
  }

  async function collect(tag, label) {
    const collected = [];
    const deadline = Date.now() + timeoutMs;
    while (true) {
      if (Date.now() > deadline) {
        destroy();
        throw new Error("IMAP 指令逾時");
      }
      const response = await waitFor((item) => item.metadata.startsWith(tag + " ") || item.metadata === tag || item.metadata.startsWith("* ") || item.metadata.startsWith("+"));
      if (response.metadata.startsWith(tag + " ") || response.metadata === tag) {
        const status = response.metadata.slice(tag.length).trim();
        if (!/^OK(?:\s|$)/i.test(status)) {
          // Never include server text: it may echo credentials.
          throw new Error("IMAP " + label + " 失敗");
        }
        return collected;
      }
      if (response.metadata.startsWith("+")) throw new Error("IMAP " + label + " 收到非預期回應");
      collected.push(response);
    }
  }

  function nextTag() {
    sequence += 1;
    return "A" + String(sequence).padStart(4, "0");
  }

  async function command(text) {
    const allowed =
      text === "EXAMINE INBOX" ||
      text === "UID SEARCH ALL" ||
      text === "UID SEARCH UNSEEN" ||
      text === "LOGOUT" ||
      /^UID FETCH [1-9]\d* \(UID FLAGS BODY\.PEEK\[\]\)$/.test(text);
    if (!allowed) throw new Error("已拒絕非唯讀 IMAP 指令");
    const tag = nextTag();
    responses = [];
    write(tag + " " + text + "\r\n");
    return collect(tag, text.split(" ").slice(0, 2).join(" "));
  }

  async function login() {
    const user = String(config.user ?? "");
    const password = String(config.password ?? "");
    if (!user || !password) throw new Error("缺少 IMAP 登入資料");
    for (const value of [user, password]) {
      if (/[\r\n\0]/.test(value)) throw new Error("IMAP 登入資料含有無效字元");
    }
    const tag = nextTag();
    responses = [];
    const args = [user, password];
    let prefix = tag + " LOGIN ";
    for (let i = 0; i < args.length; i += 1) {
      const value = args[i];
      const ending = i === args.length - 1 ? "\r\n" : " ";
      if (/^[\x20-\x7e]*$/.test(value)) {
        prefix += quoted(value) + ending;
      } else {
        // Use a synchronizing literal for non-ASCII credentials.
        const bytes = Buffer.from(value, "utf8");
        write(prefix + "{" + bytes.length + "}\r\n");
        await waitFor((item) => item.metadata.startsWith("+") || item.metadata.startsWith(tag + " ")).then((response) => {
          if (!response.metadata.startsWith("+")) throw new Error("IMAP LOGIN 失敗");
        });
        write(bytes);
        prefix = ending;
      }
    }
    write(prefix);
    await collect(tag, "LOGIN");
  }

  async function connect() {
    try {
      const options = {
        host: settings.host,
        port: settings.port,
        servername: settings.host,
        rejectUnauthorized: true,
      };
      socket = await withTimeout(Promise.resolve().then(() => socketFactory(options)), timeoutMs, "IMAP 連線逾時");
      if (!socket) throw new Error("IMAP 連線失敗");
      socket.on("data", onData);
      socket.on("error", () => {
        fail(new Error("IMAP 連線錯誤"));
        destroy();
      });
      socket.on("close", () => {
        fail(new Error("IMAP 連線已關閉"));
      });
      const greeting = await waitFor((item) => item.metadata.startsWith("* "), "IMAP 連線逾時");
      if (!/^\* (?:OK|PREAUTH)(?:\s|$)/i.test(greeting.metadata)) throw new Error("IMAP 伺服器未接受連線");
      if (!/^\* PREAUTH(?:\s|$)/i.test(greeting.metadata)) await login();
      return client;
    } catch (error) {
      destroy();
      throw safeError(error, [config.password], "IMAP 連線失敗");
    }
  }

  async function fetchMessages(options = {}) {
    const maxMessages = clampMessages(options.maxMessages ?? config.maxMessages);
    const unseenOnly = (options.unseenOnly ?? config.unseenOnly) !== false;
    const examined = await command("EXAMINE INBOX");
    if (examined.some((item) => /\[READ-WRITE\]/i.test(item.metadata))) {
      throw new Error("IMAP 信箱未以唯讀模式開啟");
    }
    const searched = await command(unseenOnly ? "UID SEARCH UNSEEN" : "UID SEARCH ALL");
    const found = new Set();
    for (const response of searched) {
      const match = /^\* SEARCH(?:\s+(.*))?$/i.exec(response.metadata);
      if (!match) continue;
      for (const token of (match[1] || "").trim().split(/\s+/)) {
        if (/^[1-9]\d*$/.test(token)) found.add(Number(token));
      }
    }
    const uids = [...found].sort((a, b) => a - b).slice(-maxMessages);
    const messages = [];
    for (const uid of uids) {
      const fetched = await command("UID FETCH " + uid + " (UID FLAGS BODY.PEEK[])");
      const response = fetched.find((item) =>
        /^\* \d+ FETCH\b/i.test(item.metadata) &&
        new RegExp("\\bUID\\s+" + uid + "(?:\\s|\\)|$)", "i").test(item.metadata) &&
        item.literals.length > 0
      );
      if (!response) throw new Error("IMAP 未回傳指定郵件");
      const flagsMatch = /\bFLAGS\s*\(([^)]*)\)/i.exec(response.metadata);
      const flags = flagsMatch ? flagsMatch[1].trim().split(/\s+/).filter(Boolean) : [];
      messages.push(parseRawRfc822ForShield(response.literals[0], { uid, flags }));
    }
    return messages;
  }

  async function logout() {
    try {
      if (socket && !destroyed && !failure) await command("LOGOUT");
    } finally {
      destroy();
    }
  }

  const client = { connect, fetchMessages, logout, close: destroy };
  return client;
}

function withTimeout(promise, timeoutMs, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

function safeError(error, secrets, fallback = "信箱掃描失敗") {
  const message = error instanceof Error ? error.message : fallback;
  const safe = new Error(redactSecrets(message || fallback, secrets.filter((value) => typeof value === "string" && value)));
  return safe;
}

function senderList(value) {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value === "string") return value.split(",").map((item) => item.trim()).filter(Boolean);
  return [];
}

export function parseCliArgs(argv = []) {
  const result = {
    dryRun: false,
    maxMessages: 20,
    reportFile: "./shield-report.json",
    stateFile: "./shield-scan-state.json",
    unseenOnly: true,
    trustedSenders: [],
    blockedSenders: [],
  };
  const valued = new Set(["--max-messages", "--report-file", "--state-file", "--trusted-senders", "--blocked-senders", "--provider"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === "--dry-run") { result.dryRun = true; continue; }
    if (arg === "--all") { result.unseenOnly = false; continue; }
    if (arg === "--help" || arg === "-h") { result.help = true; continue; }
    const eq = arg.indexOf("=");
    const name = eq > 0 ? arg.slice(0, eq) : arg;
    if (!valued.has(name)) throw new Error("未知的命令列參數");
    let value;
    if (eq > 0) value = arg.slice(eq + 1);
    else {
      value = argv[i + 1];
      if (value === undefined || String(value).startsWith("--")) throw new Error("命令列參數缺少值：" + name);
      i += 1;
    }
    value = String(value);
    switch (name) {
      case "--max-messages":
        if (!/^-?\d+(?:\.\d+)?$/.test(value.trim())) throw new Error("--max-messages 必須是數字");
        result.maxMessages = clampMessages(value);
        break;
      case "--report-file":
        if (!value.trim()) throw new Error("報告檔路徑不可為空");
        result.reportFile = value;
        break;
      case "--state-file":
        if (!value.trim()) throw new Error("狀態檔路徑不可為空");
        result.stateFile = value;
        break;
      case "--trusted-senders":
        result.trustedSenders = senderList(value);
        break;
      case "--blocked-senders":
        result.blockedSenders = senderList(value);
        break;
      case "--provider":
        value = value.trim().toLowerCase();
        if (!["gmail", "outlook", "hotmail", "custom"].includes(value)) throw new Error("不支援的 IMAP 服務類型");
        result.provider = value;
        break;
    }
  }
  return result;
}

function loadStateFile(file) {
  try {
    if (!fs.existsSync(file)) return { processed_keys: [] };
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!data || typeof data !== "object" || Array.isArray(data)) return { processed_keys: [] };
    return data;
  } catch {
    return { processed_keys: [] };
  }
}

function atomicWriteJson(file, data) {
  const target = path.resolve(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = target + "." + process.pid + "." + Date.now() + ".tmp";
  try {
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(temp, target);
  } catch (error) {
    try { fs.unlinkSync(temp); } catch { /* Temporary file may not exist. */ }
    throw error;
  }
}

function redactDeep(value, secrets) {
  if (typeof value === "string") return redactSecrets(value, secrets);
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets));
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (["body", "html", "raw", "source", "password", "appPassword", "apiKey"].includes(key)) continue;
      Object.defineProperty(out, redactSecrets(key, secrets), {
        value: key === "paid_fallback" ? false : redactDeep(item, secrets),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  return value;
}

function emit(logger, level, message, secrets) {
  const safe = redactSecrets(message, secrets);
  if (typeof logger === "function") {
    logger(safe);
    return;
  }
  if (!logger) return;
  if (level === "error" && typeof logger.error === "function") logger.error(safe);
  else if (typeof logger.log === "function") logger.log(safe);
  else if (typeof logger.info === "function") logger.info(safe);
  else if (typeof logger.write === "function") logger.write(safe + "\n");
}

function credentialEnv(env) {
  const originalPass = String(env.DARKSTAR_MAIL_PASS ?? "");
  const mailPass = normalizePassword(originalPass);
  const groqKey = String(env.GROQ_API_KEY ?? "").trim();
  const geminiKey = String(env.GEMINI_API_KEY ?? "").trim();
  return {
    user: String(env.DARKSTAR_MAIL_USER ?? "").trim(),
    mailPass,
    groqKey,
    geminiKey,
    secrets: [...new Set([originalPass, mailPass, groqKey, geminiKey].filter(Boolean))],
  };
}

async function closeClient(client, healthy) {
  if (!client) return;
  try {
    if (healthy && typeof client.logout === "function") await client.logout();
  } catch {
    // A failed logout does not invalidate an otherwise completed read-only scan.
  } finally {
    try {
      if (typeof client.close === "function") await client.close();
      else if (typeof client.destroy === "function") await client.destroy();
    } catch { /* Ignore cleanup errors. */ }
  }
}

export async function runShieldScan(options = {}) {
  const env = options.env ?? process.env;
  const logger = options.logger === undefined ? console : options.logger;
  const credentials = credentialEnv(env);
  const secrets = [...credentials.secrets, ...(Array.isArray(options.redactValues) ? options.redactValues : [])]
    .filter((value) => typeof value === "string" && value);
  let client = null;
  let healthy = false;

  try {
    if (options.paid_fallback || options.semantic?.paid_fallback) {
      throw new Error("已拒絕付費 API 備援；paid_fallback: false");
    }
    if (!credentials.user || !credentials.mailPass) {
      throw new Error("缺少環境變數 DARKSTAR_MAIL_USER 或 DARKSTAR_MAIL_PASS");
    }
    const maxMessages = clampMessages(options.maxMessages);
    const unseenOnly = options.unseenOnly !== false;
    const dryRun = options.dryRun === true;
    const reportFile = path.resolve(options.reportFile || "./shield-report.json");
    const stateFile = path.resolve(options.stateFile || "./shield-scan-state.json");
    if (reportFile === stateFile) throw new Error("報告檔與狀態檔不可使用相同路徑");

    const connection = resolveImapConfig({
      provider: options.provider,
      host: options.host,
      port: options.port,
    }, env);
    const config = {
      ...connection,
      user: credentials.user,
      password: credentials.mailPass,
      maxMessages,
      unseenOnly,
      timeoutMs: options.timeoutMs,
    };
    const state = loadStateFile(stateFile);

    const factory = options.imapClientFactory || createReadOnlyImapClient;
    client = await factory(config, options.socketFactory ? { socketFactory: options.socketFactory } : {});
    if (!client) throw new Error("無法建立 IMAP 用戶端");
    if (typeof client.connect === "function") await client.connect();

    let messages;
    if (typeof client.fetchMessages === "function") messages = await client.fetchMessages({ maxMessages, unseenOnly });
    else throw new Error("IMAP 用戶端不支援讀取郵件");
    if (!Array.isArray(messages)) throw new Error("IMAP 用戶端回傳格式無效");
    messages = messages.slice(-maxMessages);
    healthy = true;
    await closeClient(client, true);
    client = null;

    const provider = credentials.groqKey ? "groq" : credentials.geminiKey ? "gemini" : "groq";
    const apiKey = credentials.groqKey || credentials.geminiKey || "";
    const scan = await runImapShieldScan(messages, {
      trustedSenders: senderList(options.trustedSenders),
      blockedSenders: senderList(options.blockedSenders),
      unseenOnly,
      state,
      semantic: {
        enabled: true,
        provider,
        apiKey,
        fetchImpl: options.fetchImpl,
        paid_fallback: false,
      },
      redactValues: secrets,
    });

    const report = redactDeep({
      ...scan,
      title: "暗星攔截回報",
      read_only_imap: true,
      paid_fallback: false,
    }, secrets);
    report.read_only_imap = true;
    report.paid_fallback = false;
    const nextState = {
      processed_keys: (scan.next_state?.processed_keys || []).map((key) => redactSecrets(String(key), secrets)),
    };

    if (!dryRun) {
      atomicWriteJson(reportFile, report);
      atomicWriteJson(stateFile, nextState);
    }

    const s = report.summary;
    emit(logger, "log", [
      "🛡️ 暗星攔截回報" + (dryRun ? "（試跑，未寫入檔案）" : ""),
      "唯讀 IMAP · 已掃描 " + s.scanned_count + " 封 · 攔截 " + s.intercepted_total + " 封",
      "詐騙 " + s.counts.scam + " / 釣魚 " + s.counts.phishing + " / 病毒 " + s.counts.virus + " / 官方認證 " + s.counts.official_verified,
      "略過已讀 " + s.skipped_read_count + " 封 · 略過重複 " + s.skipped_duplicate_count + " 封",
      "免費 AI 呼叫 " + s.semantic_calls_made + " 次 · 本機規則備援 " + s.semantic_fallback_count + " 次 · paid_fallback: false",
    ].join("\n"), secrets);
    return report;
  } catch (error) {
    throw safeError(error, secrets);
  } finally {
    if (client) await closeClient(client, healthy);
  }
}

export async function main(argv = process.argv.slice(2), dependencies = {}) {
  const env = dependencies.env ?? process.env;
  const stdout = dependencies.stdout ?? process.stdout;
  const stderr = dependencies.stderr ?? process.stderr;
  const secrets = credentialEnv(env).secrets;
  try {
    const args = parseCliArgs(argv);
    if (args.help) {
      stdout.write("用法：node shield-scan-cli.mjs [--dry-run] [--max-messages N] [--report-file path] [--state-file path] [--all] [--trusted-senders csv] [--blocked-senders csv] [--provider gmail|outlook|hotmail|custom]\n");
      return 0;
    }
    await runShieldScan({
      ...dependencies.options,
      ...args,
      env,
      logger: {
        log: (message) => stdout.write(redactSecrets(String(message), secrets) + "\n"),
        error: (message) => stderr.write(redactSecrets(String(message), secrets) + "\n"),
      },
    });
    return 0;
  } catch (error) {
    stderr.write(redactSecrets("信箱掃描失敗：" + (error instanceof Error ? error.message : "未知錯誤"), secrets) + "\n");
    return 1;
  }
}

function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntrypoint()) {
  main().then((code) => { process.exitCode = code; });
}
