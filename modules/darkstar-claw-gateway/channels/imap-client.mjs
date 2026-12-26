// Compact IMAP4rev1 client over implicit TLS. Pure Node.js built-ins.
// Credentials are never included in errors, logs, or thrown messages.
import tls from "node:tls";

const DEFAULT_TIMEOUT_MS = 15000;

function imapError(code) {
  const err = new Error(code);
  err.code = code;
  return err;
}

function quoteImap(value) {
  return '"' + String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function normalizeCharset(charset) {
  const cs = String(charset ?? "utf-8").trim().toLowerCase().replace(/_/g, "-");
  if (cs === "utf8") return "utf-8";
  if (cs === "gb2312" || cs === "gbk" || cs === "gb18030" || cs === "cp936") return "gbk";
  if (cs === "big5" || cs === "big5-hkscs" || cs === "cp950") return "big5";
  return cs || "utf-8";
}

function decodeBytes(buf, charset) {
  const bytes = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const cs = normalizeCharset(charset);
  try {
    return new TextDecoder(cs, { fatal: false }).decode(bytes);
  } catch {
    try {
      return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
      return bytes.toString("latin1");
    }
  }
}

function decodeQWord(text) {
  const src = String(text ?? "").replace(/_/g, " ");
  const bytes = [];
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(src.charCodeAt(i) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

export function decodeRfc2047(input) {
  const text = String(input ?? "");
  const re = /=\?([^?\s]+)\?([bBqQ])\?([^?]*)\?=/g;
  const parts = [];
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    parts.push({ type: "text", value: text.slice(last, match.index) });
    const charset = match[1].split("*")[0];
    const enc = match[2].toUpperCase();
    const payload = match[3];
    let bytes;
    if (enc === "B") {
      bytes = Buffer.from(payload.replace(/\s+/g, ""), "base64");
    } else {
      bytes = decodeQWord(payload);
    }
    parts.push({ type: "word", value: decodeBytes(bytes, charset) });
    last = match.index + match[0].length;
  }
  parts.push({ type: "text", value: text.slice(last) });
  let out = "";
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (part.type === "text") {
      const prevWord = i > 0 && parts[i - 1].type === "word";
      const nextWord = i + 1 < parts.length && parts[i + 1].type === "word";
      if (prevWord && nextWord && /^[ \t\r\n]*$/.test(part.value)) continue;
      out += part.value;
    } else {
      out += part.value;
    }
  }
  return out;
}

export function decodeQuotedPrintable(input, charset = "utf-8") {
  const src = String(input ?? "").replace(/=\r?\n/g, "");
  const bytes = [];
  for (let i = 0; i < src.length; i += 1) {
    if (src[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(src.slice(i + 1, i + 3))) {
      bytes.push(parseInt(src.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(src.charCodeAt(i) & 0xff);
    }
  }
  return decodeBytes(Buffer.from(bytes), charset);
}

export function decodeBase64Body(input, charset = "utf-8") {
  const cleaned = String(input ?? "").replace(/\s+/g, "");
  return decodeBytes(Buffer.from(cleaned, "base64"), charset);
}

export function extractEmailAddress(value) {
  const text = decodeRfc2047(String(value ?? ""));
  const angle = text.match(/<([^>]+)>/);
  const raw = angle ? angle[1] : text;
  const found = raw.match(/[^\s<>"',;]+@[^\s<>"',;]+/);
  return found ? found[0].trim().toLowerCase() : "";
}

function unfoldHeaders(headerText) {
  return String(headerText ?? "").replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ");
}

function parseHeaderBlock(headerText) {
  const headers = {};
  const unfolded = unfoldHeaders(headerText);
  for (const line of unfolded.split("\n")) {
    if (!line.trim()) continue;
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const name = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (headers[name]) headers[name] += " " + value;
    else headers[name] = value;
  }
  return headers;
}

function headerParam(value, name) {
  const re = new RegExp(name + "\\s*=\\s*(\"([^\"]*)\"|([^;\\s]+))", "i");
  const match = String(value ?? "").match(re);
  if (!match) return "";
  return match[2] ?? match[3] ?? "";
}

function splitHeaderBody(raw) {
  const text = Buffer.isBuffer(raw) ? raw.toString("latin1") : String(raw ?? "");
  const normalized = text.replace(/\r\n/g, "\n");
  const idx = normalized.indexOf("\n\n");
  if (idx < 0) return { headerText: normalized, body: "" };
  return { headerText: normalized.slice(0, idx), body: normalized.slice(idx + 2) };
}

function decodePartBody(body, headers) {
  const encoding = String(headers["content-transfer-encoding"] ?? "").trim().toLowerCase();
  const charset = headerParam(headers["content-type"], "charset") || "utf-8";
  if (encoding === "base64") return decodeBase64Body(body, charset);
  if (encoding === "quoted-printable") return decodeQuotedPrintable(body, charset);
  return decodeBytes(Buffer.from(String(body ?? ""), "latin1"), charset);
}

function stripHtml(html) {
  return String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitMultipart(body, boundary) {
  const text = String(body ?? "").replace(/\r\n/g, "\n");
  const marker = "--" + boundary;
  const chunks = text.split(marker);
  const parts = [];
  for (const chunk of chunks) {
    const trimmed = chunk.replace(/^\n/, "");
    if (!trimmed || trimmed.startsWith("--")) continue;
    parts.push(trimmed.replace(/\n$/, ""));
  }
  return parts;
}

function extractBody(rawBody, headers, depth = 0) {
  const contentType = String(headers["content-type"] ?? "text/plain");
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (mime.startsWith("multipart/") && depth < 4) {
    const boundary = headerParam(contentType, "boundary");
    if (!boundary) return decodePartBody(rawBody, headers);
    const parts = splitMultipart(rawBody, boundary).map((part) => {
      const split = splitHeaderBody(part);
      return { headers: parseHeaderBlock(split.headerText), body: split.body };
    });
    const plain = parts.find((part) => String(part.headers["content-type"] ?? "text/plain").split(";")[0].trim().toLowerCase() === "text/plain");
    if (plain) return extractBody(plain.body, plain.headers, depth + 1);
    const nested = parts.find((part) => String(part.headers["content-type"] ?? "").toLowerCase().startsWith("multipart/"));
    if (nested) return extractBody(nested.body, nested.headers, depth + 1);
    const html = parts.find((part) => String(part.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase() === "text/html");
    if (html) return stripHtml(extractBody(html.body, html.headers, depth + 1));
    if (parts[0]) return extractBody(parts[0].body, parts[0].headers, depth + 1);
    return "";
  }
  const decoded = decodePartBody(rawBody, headers);
  if (mime === "text/html") return stripHtml(decoded);
  return decoded;
}

function messageIds(value) {
  const text = String(value ?? "");
  const ids = text.match(/<[^>]+>/g);
  if (ids) return ids.map((id) => id.trim());
  const trimmed = text.trim();
  return trimmed ? [trimmed] : [];
}

export function parseRfc822Message(raw) {
  const split = splitHeaderBody(raw);
  const headers = parseHeaderBlock(split.headerText);
  const subject = decodeRfc2047(headers.subject ?? "");
  const from = decodeRfc2047(headers.from ?? "");
  const to = decodeRfc2047(headers.to ?? "");
  return {
    subject,
    from,
    fromAddress: extractEmailAddress(headers.from ?? ""),
    to,
    date: headers.date ?? "",
    messageId: (headers["message-id"] ?? "").trim(),
    inReplyTo: (headers["in-reply-to"] ?? "").trim(),
    references: messageIds(headers.references ?? ""),
    contentType: headers["content-type"] ?? "",
    contentTransferEncoding: headers["content-transfer-encoding"] ?? "",
    body: extractBody(split.body, headers).replace(/\s+$/g, ""),
    headers,
  };
}

export function parseSearchUnseenResponse(text) {
  const src = Buffer.isBuffer(text) ? text.toString("latin1") : String(text ?? "");
  const ids = [];
  for (const line of src.split(/\r?\n/)) {
    const match = line.match(/^\*\s+SEARCH\b(.*)$/i);
    if (!match) continue;
    for (const token of match[1].trim().split(/\s+/)) {
      if (/^\d+$/.test(token)) ids.push(Number(token));
    }
  }
  return ids;
}

function literalLengthAtEnd(line) {
  const match = /\{(\d+)\+?\}$/.exec(line);
  return match ? Number(match[1]) : null;
}

// Split a byte buffer into complete logical IMAP responses, honoring {N} literals.
export function splitImapResponses(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const responses = [];
  let offset = 0;
  while (offset < buf.length) {
    const start = offset;
    const pieces = [];
    let cursor = offset;
    let complete = false;
    while (cursor < buf.length) {
      const crlf = buf.indexOf("\r\n", cursor, "latin1");
      if (crlf < 0) break;
      const line = buf.subarray(cursor, crlf).toString("latin1");
      pieces.push(buf.subarray(cursor, crlf + 2));
      cursor = crlf + 2;
      const lit = literalLengthAtEnd(line);
      if (lit != null) {
        if (cursor + lit > buf.length) {
          cursor = -1;
          break;
        }
        pieces.push(buf.subarray(cursor, cursor + lit));
        cursor += lit;
        continue;
      }
      complete = true;
      break;
    }
    if (!complete || cursor < 0) break;
    responses.push(Buffer.concat(pieces));
    offset = cursor;
    if (offset === start) break;
  }
  return { responses, rest: buf.subarray(offset) };
}

function responseTag(response) {
  const text = response.toString("latin1");
  const match = /^(\S+)\s+(OK|NO|BAD)\b/i.exec(text);
  if (!match) return null;
  return { tag: match[1], status: match[2].toUpperCase() };
}

function extractFetchLiteral(response) {
  const buf = Buffer.isBuffer(response) ? response : Buffer.from(response);
  const text = buf.toString("latin1");
  const match = /\{(\d+)\+?\}\r\n/.exec(text);
  if (!match) return null;
  const start = match.index + match[0].length;
  const len = Number(match[1]);
  return buf.subarray(start, start + len);
}

export function createImapClient(options = {}) {
  const host = String(options.host ?? "");
  const port = Number(options.port ?? 993);
  const timeoutMs = Number(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const connectImpl = options.tlsConnect ?? ((opts) => tls.connect(opts));
  let socket = null;
  let buffer = Buffer.alloc(0);
  const ready = [];
  let pending = [];
  let closed = false;
  let tagSeq = 0;

  function rejectWaiters(code) {
    const waiters = pending;
    pending = [];
    for (const waiter of waiters) waiter.reject(imapError(code));
  }

  function destroy() {
    closed = true;
    try { socket?.destroy(); } catch {}
    rejectWaiters("IMAP_CLOSED");
  }

  function fail(code) {
    closed = true;
    try { socket?.destroy(); } catch {}
    rejectWaiters(code);
  }

  function pump() {
    const split = splitImapResponses(buffer);
    buffer = Buffer.from(split.rest);
    for (const response of split.responses) ready.push(response);
    while (ready.length && pending.length) pending.shift().resolve(ready.shift());
  }

  function onData(chunk) {
    buffer = Buffer.concat([buffer, Buffer.from(chunk)]);
    pump();
  }

  function readResponse() {
    if (ready.length) return Promise.resolve(ready.shift());
    if (closed) return Promise.reject(imapError("IMAP_CLOSED"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail("IMAP_TIMEOUT"), timeoutMs);
      pending.push({
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
    });
  }

  async function connect() {
    if (!host) throw imapError("IMAP_NOT_CONFIGURED");
    socket = connectImpl({ host, port, servername: host, rejectUnauthorized: options.rejectUnauthorized !== false });
    socket.setTimeout(timeoutMs, () => fail("IMAP_TIMEOUT"));
    socket.on("data", onData);
    socket.on("error", () => fail("IMAP_UNAVAILABLE"));
    socket.on("close", () => { if (!closed) fail("IMAP_CLOSED"); });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        fail("IMAP_TIMEOUT");
        reject(imapError("IMAP_TIMEOUT"));
      }, timeoutMs);
      socket.once("secureConnect", () => { clearTimeout(timer); resolve(); });
      socket.once("error", () => { clearTimeout(timer); reject(imapError("IMAP_UNAVAILABLE")); });
    });
    const greeting = await readResponse();
    if (!/^\*\s+(OK|PREAUTH)\b/i.test(greeting.toString("latin1"))) throw imapError("IMAP_GREETING_FAILED");
  }

  async function command(text, { sensitive = false } = {}) {
    if (!socket || closed) throw imapError("IMAP_CLOSED");
    tagSeq += 1;
    const tag = "A" + String(tagSeq).padStart(3, "0");
    socket.write(tag + " " + text + "\r\n");
    const untagged = [];
    while (true) {
      const response = await readResponse();
      const tagged = responseTag(response);
      if (tagged && tagged.tag === tag) {
        if (tagged.status !== "OK") {
          throw imapError(sensitive ? "IMAP_LOGIN_FAILED" : "IMAP_COMMAND_FAILED");
        }
        return untagged;
      }
      untagged.push(response);
    }
  }

  async function login(user, pass) {
    try {
      await command("LOGIN " + quoteImap(user) + " " + quoteImap(pass), { sensitive: true });
    } catch (err) {
      const code = err?.code === "IMAP_TIMEOUT" ? "IMAP_TIMEOUT" : "IMAP_LOGIN_FAILED";
      throw imapError(code);
    }
  }

  async function selectInbox() {
    await command("SELECT INBOX");
  }

  async function searchUnseen() {
    const untagged = await command("SEARCH UNSEEN");
    const joined = Buffer.concat(untagged.map((item) => Buffer.from(item)));
    return parseSearchUnseenResponse(joined);
  }

  async function fetchMessage(seq) {
    const untagged = await command("FETCH " + Number(seq) + " (BODY.PEEK[])");
    for (const response of untagged) {
      const literal = extractFetchLiteral(response);
      if (literal) return parseRfc822Message(literal);
    }
    return null;
  }

  async function logout() {
    try { await command("LOGOUT"); } catch {}
    destroy();
  }

  return {
    connect,
    login,
    selectInbox,
    searchUnseen,
    fetchMessage,
    logout,
    destroy,
  };
}

export async function fetchUnseenMessages(options = {}) {
  const client = options.client ?? createImapClient(options);
  const maxMessages = Number.isInteger(options.maxMessages) && options.maxMessages > 0 ? options.maxMessages : 20;
  try {
    await client.connect();
    await client.login(options.user, options.pass);
    await client.selectInbox();
    const ids = await client.searchUnseen();
    const selected = ids.slice(0, maxMessages);
    const messages = [];
    for (const id of selected) {
      const message = await client.fetchMessage(id);
      if (message) messages.push({ seq: id, ...message });
    }
    await client.logout();
    return messages;
  } catch (err) {
    try { client.destroy(); } catch {}
    const code = typeof err?.code === "string" && err.code.startsWith("IMAP_") ? err.code : "IMAP_FAILED";
    throw imapError(code);
  }
}
