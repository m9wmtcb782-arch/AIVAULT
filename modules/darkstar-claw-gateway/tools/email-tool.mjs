// Controlled email tool. Drafts stay on disk. Sending is off by default and always needs approval.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";
import crypto from "node:crypto";
import { resolveMailConfig } from "../mail-presets.mjs";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function validEmail(value) {
  return EMAIL.test(normalizeEmail(value));
}

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export function draftEmail(args = {}, options = {}) {
  const to = normalizeEmail(args.to);
  const subject = String(args.subject ?? "").trim();
  const body = String(args.body ?? "");
  if (!validEmail(to)) return { ok: false, code: "INVALID_RECIPIENT" };
  if (!subject) return { ok: false, code: "SUBJECT_REQUIRED" };
  if (!body.trim()) return { ok: false, code: "BODY_REQUIRED" };
  if (!options.dataDir) return { ok: false, code: "DATA_DIR_REQUIRED" };
  const dir = path.join(options.dataDir, "drafts");
  fs.mkdirSync(dir, { recursive: true });
  const id = "draft-" + Math.random().toString(36).slice(2, 10);
  const base = stamp() + "-" + id;
  const record = { id, to, subject, body, createdAt: new Date().toISOString() };
  const jsonPath = path.join(dir, base + ".json");
  const mdPath = path.join(dir, base + ".md");
  fs.writeFileSync(jsonPath, JSON.stringify(record, null, 2), "utf8");
  fs.writeFileSync(mdPath, "# " + subject + "\n\n- to: " + to + "\n- id: " + id + "\n- createdAt: " + record.createdAt + "\n\n" + body + "\n", "utf8");
  return { ok: true, code: "OK", risk: "low", id, to, subject, json: path.join("drafts", base + ".json"), markdown: path.join("drafts", base + ".md"), networkCalls: 0 };
}

function approvalOk(approval) {
  if (!approval) return false;
  if (typeof approval === "string") return approval.length >= 8;
  return approval.approved === true && typeof approval.decisionId === "string" && approval.decisionId.length >= 8;
}

export function isLoopbackSmtpHost(host) {
  return LOOPBACK.has(String(host ?? "").trim().toLowerCase());
}

// implicit TLS, STARTTLS, or test-only plain loopback. Plain SMTP is never used off loopback.
export function selectSmtpMode({ host, port, secure, allowPlainLoopbackForTest } = {}) {
  const h = String(host ?? "").trim().toLowerCase();
  const p = Number(port);
  if (secure === true || p === 465) return "tls";
  if (allowPlainLoopbackForTest === true && isLoopbackSmtpHost(h)) return "plain-loopback";
  return "starttls";
}

export function dotStuff(payload) {
  const normalized = String(payload ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
  return normalized.split("\r\n").map((line) => (line.startsWith(".") ? "." + line : line)).join("\r\n");
}

function wrap76(b64) {
  const lines = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join("\r\n");
}

export function encodeSubject(subject) {
  const text = String(subject ?? "").replace(/[\r\n]+/g, " ");
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const bytes = Buffer.from(text, "utf8");
  const words = [];
  let offset = 0;
  // RFC 2047 encoded-word max is 75 chars. "=?UTF-8?B?" + 60 base64 chars + "?=" = 72.
  const maxBytes = 45;
  while (offset < bytes.length) {
    let end = Math.min(bytes.length, offset + maxBytes);
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    if (end <= offset) end = Math.min(bytes.length, offset + maxBytes);
    words.push("=?UTF-8?B?" + bytes.subarray(offset, end).toString("base64") + "?=");
    offset = end;
  }
  return words.join("\r\n ");
}

export function buildRfc5322Message({ from, to, subject, body, date, messageId } = {}) {
  const domain = String(from ?? "").split("@")[1] || "darkstar.local";
  const id = messageId ?? "<" + crypto.randomUUID() + "@" + domain + ">";
  const when = date ?? new Date().toUTCString();
  const encodedBody = wrap76(Buffer.from(String(body ?? ""), "utf8").toString("base64"));
  const headers = [
    "From: " + from,
    "To: " + to,
    "Subject: " + encodeSubject(subject),
    "Date: " + when,
    "Message-ID: " + id,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const payload = headers + "\r\n\r\n" + encodedBody;
  return { payload, data: dotStuff(payload) + "\r\n.\r\n", messageId: id };
}

function attachReader(socket, timeoutMs, onFatal) {
  let buf = "";
  let lines = [];
  const queue = [];
  const waiters = [];
  const failAll = (code) => {
    while (waiters.length) waiters.shift().reject(Object.assign(new Error(code), { code }));
  };
  const onData = (chunk) => {
    buf += chunk.toString("utf8");
    while (true) {
      const idx = buf.indexOf("\r\n");
      if (idx < 0) break;
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const match = /^(\d{3})([ -])/.exec(line);
      if (!match) continue;
      lines.push(line);
      if (match[2] === " ") {
        const reply = { code: Number(match[1]), lines, text: lines.join("\n") };
        lines = [];
        if (waiters.length) waiters.shift().resolve(reply);
        else queue.push(reply);
      }
    }
  };
  const onError = () => { failAll("SMTP_UNAVAILABLE"); onFatal?.("SMTP_UNAVAILABLE"); };
  const onTimeout = () => { failAll("SMTP_TIMEOUT"); onFatal?.("SMTP_TIMEOUT"); };
  const onClose = () => { failAll("SMTP_UNAVAILABLE"); };
  socket.on("data", onData);
  socket.on("error", onError);
  socket.on("close", onClose);
  socket.setTimeout(timeoutMs, onTimeout);
  return {
    read() {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
    detach() {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.setTimeout(0);
    },
  };
}

function smtpSend(env, message, options = {}) {
  const mail = resolveMailConfig(env);
  const host = String(mail.smtp.host ?? "");
  const port = Number(mail.smtp.port ?? 465);
  const user = String(mail.smtp.user ?? "");
  const pass = String(mail.smtp.pass ?? "");
  const from = String(mail.smtp.from || user);
  if (!host || !user || !pass || !from) return Promise.resolve({ ok: false, code: "SMTP_NOT_CONFIGURED" });
  const mode = selectSmtpMode({
    host,
    port,
    secure: options.secure === true || mail.smtp.secure === true,
    allowPlainLoopbackForTest: options.allowPlainLoopbackForTest === true,
  });
  if (options.allowPlainLoopbackForTest === true && !isLoopbackSmtpHost(host) && mode !== "tls" && port !== 465) {
    // Flag is ignored off loopback; STARTTLS remains required.
  }
  const timeoutMs = options.timeoutMs ?? 15000;
  const secrets = [pass, Buffer.from(pass).toString("base64"), user, Buffer.from(user).toString("base64")].filter(Boolean);

  return new Promise((resolve) => {
    let socket = null;
    let reader = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      resolve(result);
    };
    const fail = (code) => finish({ ok: false, code });

    const expect = async (codes) => {
      const reply = await reader.read();
      if (!codes.includes(reply.code)) {
        const err = new Error("SMTP_REJECTED");
        err.code = reply.code === 535 ? "SMTP_AUTH_FAILED" : "SMTP_REJECTED";
        throw err;
      }
      return reply;
    };
    const send = (line) => { socket.write(line + "\r\n"); };

    const run = async () => {
      await expect([220]);
      send("EHLO darkstar.local");
      await expect([250]);
      if (mode === "starttls") {
        send("STARTTLS");
        await expect([220]);
        reader.detach();
        const plain = socket;
        socket = await new Promise((res, rej) => {
          const upgraded = tls.connect({ socket: plain, servername: host, rejectUnauthorized: true }, () => {
            clearTimeout(timer);
            res(upgraded);
          });
          const timer = setTimeout(() => {
            upgraded.destroy();
            rej(Object.assign(new Error("SMTP_TIMEOUT"), { code: "SMTP_TIMEOUT" }));
          }, timeoutMs);
          upgraded.once("error", (err) => {
            clearTimeout(timer);
            rej(err);
          });
        });
        reader = attachReader(socket, timeoutMs, fail);
        send("EHLO darkstar.local");
        await expect([250]);
      }
      send("AUTH LOGIN");
      await expect([334]);
      send(Buffer.from(user).toString("base64"));
      await expect([334]);
      send(Buffer.from(pass).toString("base64"));
      await expect([235]);
      send("MAIL FROM:<" + from + ">");
      await expect([250]);
      send("RCPT TO:<" + message.to + ">");
      await expect([250, 251]);
      send("DATA");
      await expect([354]);
      const built = buildRfc5322Message({ from, to: message.to, subject: message.subject, body: message.body });
      socket.write(built.data);
      await expect([250]);
      send("QUIT");
      await expect([221]);
      finish({ ok: true, code: "SENT" });
    };

    const onFatal = (code) => fail(code);
    if (mode === "tls") {
      socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
      socket.once("secureConnect", () => {});
    } else {
      socket = net.connect({ host, port });
    }
    reader = attachReader(socket, timeoutMs, onFatal);
    socket.once("error", () => fail("SMTP_UNAVAILABLE"));
    run().catch((err) => {
      const code = err?.code === "SMTP_AUTH_FAILED" || err?.code === "SMTP_TIMEOUT" || err?.code === "SMTP_UNAVAILABLE" ? err.code : "SMTP_REJECTED";
      const text = String(err?.message ?? "");
      if (secrets.some((s) => s && text.includes(s))) fail(code);
      else fail(code);
    });
  });
}

export async function sendEmail(args = {}, options = {}, approval = null) {
  if (options.enableEmail !== true) return { ok: false, code: "TOOL_DISABLED", tool: "send_email", transportCalls: 0 };
  const to = normalizeEmail(args.to);
  if (!validEmail(to)) return { ok: false, code: "INVALID_RECIPIENT", transportCalls: 0 };
  const allow = (options.allowEmailTo ?? []).map(normalizeEmail);
  if (!allow.includes(to)) return { ok: false, code: "RECIPIENT_NOT_ALLOWED", transportCalls: 0 };
  if (!approvalOk(approval)) return { ok: false, code: "APPROVAL_REQUIRED", status: "WAITING_APPROVAL", risk: "high", transportCalls: 0 };
  const message = { to, subject: String(args.subject ?? ""), body: String(args.body ?? "") };
  let result;
  if (typeof options.emailTransport === "function") result = await options.emailTransport(message);
  else result = await smtpSend(options.env ?? process.env, message, options);
  if (!result?.ok) return { ok: false, code: result?.code ?? "SEND_FAILED", transportCalls: 1 };
  return { ok: true, code: "SENT", risk: "high", to, subject: message.subject, transportCalls: 1 };
}

export { smtpSend };


const IMAP_LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

function imapQuote(value) {
  return '"' + String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

function extractEmail(fromHeader) {
  const text = String(fromHeader ?? "");
  const angle = text.match(/<([^>]+)>/);
  const raw = angle ? angle[1] : text;
  const m = raw.match(/[^\s<>]+@[^\s<>]+/);
  return m ? m[0].trim().toLowerCase() : "";
}

function decodeHeader(value) {
  return String(value ?? "").replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, b64) => {
    try { return Buffer.from(b64, "base64").toString("utf8"); } catch { return ""; }
  }).replace(/\r\n[ \t]/g, " ").trim();
}

function parseMessage(raw) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n");
  const split = text.indexOf("\n\n");
  const headerText = split >= 0 ? text.slice(0, split) : text;
  let body = split >= 0 ? text.slice(split + 2) : "";
  const headers = {};
  let current = "";
  for (const line of headerText.split("\n")) {
    if (/^[ \t]/.test(line) && current) headers[current] += " " + line.trim();
    else {
      const idx = line.indexOf(":");
      if (idx > 0) {
        current = line.slice(0, idx).trim().toLowerCase();
        headers[current] = line.slice(idx + 1).trim();
      }
    }
  }
  const encoding = String(headers["content-transfer-encoding"] ?? "").toLowerCase();
  if (encoding === "base64") {
    try { body = Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8"); } catch {}
  }
  return {
    from: extractEmail(headers.from),
    subject: decodeHeader(headers.subject ?? ""),
    date: headers.date ?? "",
    text: body,
  };
}

function createImapReader(socket) {
  let buf = Buffer.alloc(0);
  const replies = [];
  const waiters = [];
  let current = { lines: [], literals: [] };
  const flushWaiter = () => {
    if (waiters.length && replies.length) waiters.shift().resolve(replies.shift());
  };
  const onData = (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    while (true) {
      if (current.expectLiteral != null) {
        if (buf.length < current.expectLiteral) break;
        current.literals.push(buf.subarray(0, current.expectLiteral).toString("utf8"));
        buf = buf.subarray(current.expectLiteral);
        current.expectLiteral = null;
        continue;
      }
      const idx = buf.indexOf("\r\n");
      if (idx < 0) break;
      const line = buf.subarray(0, idx).toString("utf8");
      buf = buf.subarray(idx + 2);
      current.lines.push(line);
      const lit = line.match(/\{(\d+)\}$/);
      if (lit) {
        current.expectLiteral = Number(lit[1]);
        continue;
      }
      if (current.tag && new RegExp("^" + current.tag + " (OK|NO|BAD)\\b", "i").test(line)) {
        const status = line.split(" ")[1].toUpperCase();
        replies.push({ status, lines: current.lines, literals: current.literals, text: current.lines.join("\n") });
        current = { lines: [], literals: [], tag: current.tag };
        flushWaiter();
      } else if (!current.tag && /^\* /.test(line) && /OK/i.test(line) && current.lines.length === 1) {
        replies.push({ status: "OK", greeting: true, lines: current.lines, literals: current.literals, text: line });
        current = { lines: [], literals: [] };
        flushWaiter();
      }
    }
  };
  socket.on("data", onData);
  return {
    setTag(tag) { current.tag = tag; },
    read() {
      if (replies.length) return Promise.resolve(replies.shift());
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
    },
    fail(code) {
      while (waiters.length) waiters.shift().reject(Object.assign(new Error(code), { code }));
    },
  };
}

export async function readInbox(args = {}, options = {}) {
  if (options.enableEmailRead !== true) return { ok: false, code: "TOOL_DISABLED", tool: "read_inbox", risk: "low" };
  const allow = (options.allowEmailFrom ?? []).map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  if (!allow.length) return { ok: false, code: "ALLOWLIST_REQUIRED", tool: "read_inbox", risk: "low" };
  const env = options.env ?? process.env;
  const mail = resolveMailConfig(env);
  const host = String(mail.imap.host ?? "").trim();
  const port = Number(mail.imap.port ?? 993);
  const user = String(mail.imap.user ?? "");
  const pass = String(mail.imap.pass ?? "");
  if (!host || !user || !pass) return { ok: false, code: "IMAP_NOT_CONFIGURED", tool: "read_inbox" };
  const loopback = IMAP_LOOPBACK.has(host.toLowerCase());
  const plain = options.allowPlainLoopbackForTest === true && loopback;
  const timeoutMs = options.timeoutMs ?? 15000;
  const limit = Number.isFinite(Number(args.limit)) && Number(args.limit) > 0 ? Math.min(Number(args.limit), 20) : 10;

  return await new Promise((resolve) => {
    let socket;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      const blob = JSON.stringify(result);
      if (pass && blob.includes(pass)) resolve({ ok: false, code: "IMAP_ERROR", tool: "read_inbox" });
      else resolve(result);
    };
    try {
      socket = plain ? net.connect({ host, port }) : tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    } catch {
      resolve({ ok: false, code: "IMAP_UNAVAILABLE", tool: "read_inbox" });
      return;
    }
    const reader = createImapReader(socket);
    const timer = setTimeout(() => { reader.fail("IMAP_TIMEOUT"); finish({ ok: false, code: "IMAP_TIMEOUT", tool: "read_inbox" }); }, timeoutMs);
    socket.setTimeout(timeoutMs, () => { reader.fail("IMAP_TIMEOUT"); finish({ ok: false, code: "IMAP_TIMEOUT", tool: "read_inbox" }); });
    socket.on("error", () => { reader.fail("IMAP_UNAVAILABLE"); finish({ ok: false, code: "IMAP_UNAVAILABLE", tool: "read_inbox" }); });

    const command = async (tag, line) => {
      reader.setTag(tag);
      socket.write(tag + " " + line + "\r\n");
      return reader.read();
    };

    (async () => {
      const greet = await reader.read();
      if (greet.status !== "OK") return finish({ ok: false, code: "IMAP_UNAVAILABLE", tool: "read_inbox" });
      const login = await command("A001", "LOGIN " + imapQuote(user) + " " + imapQuote(pass));
      if (login.status !== "OK") return finish({ ok: false, code: "IMAP_LOGIN_FAILED", tool: "read_inbox" });
      const selected = await command("A002", "EXAMINE INBOX");
      if (selected.status !== "OK") return finish({ ok: false, code: "IMAP_SELECT_FAILED", tool: "read_inbox" });
      const search = await command("A003", "SEARCH ALL");
      if (search.status !== "OK") return finish({ ok: false, code: "IMAP_SEARCH_FAILED", tool: "read_inbox" });
      const searchLine = search.lines.find((l) => /^\* SEARCH\b/i.test(l)) ?? "";
      const ids = searchLine.replace(/^\* SEARCH/i, "").trim().split(/\s+/).filter(Boolean);
      const latest = ids.slice(-limit);
      const messages = [];
      let n = 4;
      for (const id of latest) {
        const tag = "A" + String(n++).padStart(3, "0");
        const fetched = await command(tag, "FETCH " + id + " (BODY.PEEK[])");
        if (fetched.status !== "OK") continue;
        for (const literal of fetched.literals) {
          const parsed = parseMessage(literal);
          if (!allow.includes(parsed.from)) continue;
          const truncated = parsed.text.length > 4000;
          messages.push({
            id,
            from: parsed.from,
            subject: parsed.subject,
            date: parsed.date,
            text: truncated ? parsed.text.slice(0, 4000) : parsed.text,
            truncated,
            untrusted_content: true,
          });
        }
      }
      const logoutTag = "A" + String(n).padStart(3, "0");
      try { await command(logoutTag, "LOGOUT"); } catch {}
      clearTimeout(timer);
      finish({ ok: true, code: "OK", tool: "read_inbox", risk: "low", count: messages.length, messages });
    })().catch((err) => {
      clearTimeout(timer);
      const code = err?.code === "IMAP_TIMEOUT" ? "IMAP_TIMEOUT" : "IMAP_UNAVAILABLE";
      finish({ ok: false, code, tool: "read_inbox" });
    });
  });
}
