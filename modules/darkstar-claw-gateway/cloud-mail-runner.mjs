// Cloud mail cycle for Dark Star. New file only. Free Groq/Gemini only.
// paid_fallback is always false. Secrets are redacted from logs, summaries, and errors.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveMailConfig } from "./mail-presets.mjs";
import { sendEmail, buildRfc5322Message, dotStuff, encodeSubject, selectSmtpMode } from "./tools/email-tool.mjs";
import { SessionStore } from "./session-store.mjs";
import { createFreeCloudProviders } from "./adapters/free-cloud-adapter.mjs";
import { fetchUnseenMessages, extractEmailAddress } from "./channels/imap-client.mjs";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ALLOWED = "n_950143@hotmail.com";
const STATE_LIMIT = 500;

export function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

export function parseAllowedSenders(env = process.env) {
  const raw = typeof env?.DARKSTAR_ALLOWED_SENDERS === "string" && env.DARKSTAR_ALLOWED_SENDERS.trim()
    ? env.DARKSTAR_ALLOWED_SENDERS
    : DEFAULT_ALLOWED;
  return raw.split(",").map(normalizeEmail).filter(Boolean);
}

export function mailUserFromEnv(env = process.env) {
  return normalizeEmail(env?.DARKSTAR_MAIL_USER || env?.DARKSTAR_IMAP_USER || env?.DARKSTAR_SMTP_USER || "");
}

export function mappedMailEnv(env = process.env) {
  const next = { ...(env ?? {}) };
  const user = next.DARKSTAR_MAIL_USER;
  const pass = next.DARKSTAR_MAIL_PASS;
  if (user && !next.DARKSTAR_SMTP_USER) next.DARKSTAR_SMTP_USER = user;
  if (user && !next.DARKSTAR_IMAP_USER) next.DARKSTAR_IMAP_USER = user;
  if (user && !next.DARKSTAR_EMAIL_FROM) next.DARKSTAR_EMAIL_FROM = user;
  if (pass && !next.DARKSTAR_SMTP_PASS) next.DARKSTAR_SMTP_PASS = pass;
  if (pass && !next.DARKSTAR_IMAP_PASS) next.DARKSTAR_IMAP_PASS = pass;
  return next;
}

function secretValues(env = {}) {
  const names = [
    "DARKSTAR_MAIL_PASS",
    "DARKSTAR_SMTP_PASS",
    "DARKSTAR_IMAP_PASS",
    "GROQ_API_KEY",
    "GEMINI_API_KEY",
  ];
  const values = [];
  for (const name of names) {
    const value = env?.[name];
    if (typeof value === "string" && value.length >= 4) values.push(value);
  }
  return values;
}

export function redactSecrets(value, env = process.env) {
  const secrets = secretValues(env);
  const walk = (item) => {
    if (typeof item === "string") {
      let out = item;
      for (const secret of secrets) out = out.split(secret).join("[REDACTED]");
      out = out.replace(/\b(gsk_[A-Za-z0-9_\-]{8,}|AIza[A-Za-z0-9_\-]{8,}|sk-[A-Za-z0-9_\-]{8,})\b/g, "[REDACTED]");
      out = out.replace(/\b(pass(word)?|token|api[_-]?key)\s*[=:]\s*\S+/gi, "$1=[REDACTED]");
      return out;
    }
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      const out = {};
      for (const [k, v] of Object.entries(item)) out[k] = walk(v);
      return out;
    }
    return item;
  };
  return walk(value);
}

export function replySubject(subject) {
  const text = String(subject ?? "").trim() || "(無主旨)";
  if (/^re\s*:/i.test(text)) return text.replace(/^re\s*:/i, "Re:");
  return "Re: " + text;
}

function angleId(id) {
  const text = String(id ?? "").trim();
  if (!text) return "";
  if (text.startsWith("<") && text.endsWith(">")) return text;
  return "<" + text.replace(/^<|>$/g, "") + ">";
}

export function buildThreadHeaders(message = {}) {
  const orig = angleId(message.messageId);
  const prior = Array.isArray(message.references) ? message.references.map(angleId).filter(Boolean) : [];
  const refs = prior.slice();
  if (orig && !refs.includes(orig)) refs.push(orig);
  return {
    "In-Reply-To": orig,
    References: refs.join(" "),
  };
}

export function sessionIdFor(sender, threadKey) {
  const hash = crypto.createHash("sha256").update(normalizeEmail(sender) + "|" + String(threadKey ?? "")).digest("hex").slice(0, 24);
  return "mail_" + hash;
}

export function fingerprintMessage(message = {}) {
  const basis = [message.fromAddress ?? message.from ?? "", message.date ?? "", message.subject ?? "", message.body ?? ""].join("\n");
  return "fp_" + crypto.createHash("sha256").update(basis).digest("hex");
}

export function messageKey(message = {}) {
  const id = String(message.messageId ?? "").trim();
  return id || fingerprintMessage(message);
}

function readState(file) {
  if (!file || !fs.existsSync(file)) return { ids: [] };
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const ids = Array.isArray(data?.ids) ? data.ids.map(String) : [];
    return { ids };
  } catch {
    return { ids: [] };
  }
}

function writeStateAtomic(file, ids) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const bounded = ids.slice(-STATE_LIMIT);
  const tmp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ ids: bounded }, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, file);
  return bounded;
}

function readOptional(file) {
  try {
    if (file && fs.existsSync(file)) return fs.readFileSync(file, "utf8");
  } catch {}
  return "";
}

export function loadPersona(options = {}) {
  const dirs = [];
  if (options.personaDir) dirs.push(options.personaDir);
  if (options.dataDir) dirs.push(options.dataDir);
  dirs.push(path.join(MODULE_DIR, "personas", "darkstar"));
  const pick = (name) => {
    for (const dir of dirs) {
      const text = readOptional(path.join(dir, name));
      if (text) return text;
    }
    return "";
  };
  return {
    soul: pick("SOUL.md"),
    identity: pick("IDENTITY.md"),
    memory: pick("MEMORY.md"),
  };
}

function buildPrompt(persona, history, message) {
  const lines = [];
  if (persona.soul) lines.push("# SOUL\n" + persona.soul);
  if (persona.identity) lines.push("# IDENTITY\n" + persona.identity);
  if (persona.memory) lines.push("# MEMORY\n" + persona.memory);
  if (history.length) {
    lines.push("# HISTORY");
    for (const entry of history) lines.push(String(entry.role ?? "") + ": " + String(entry.content ?? ""));
  }
  lines.push("# EMAIL");
  lines.push("From: " + (message.fromAddress || ""));
  lines.push("Subject: " + (message.subject || ""));
  lines.push(String(message.body ?? ""));
  lines.push("請用繁體中文回覆這封信。");
  return lines.join("\n\n");
}

function headerSafe(value) {
  return String(value ?? "").replace(/[\r\n]+/g, " ").trim();
}

export function buildThreadedPayload({ from, to, subject, body, inReplyTo, references }) {
  const built = buildRfc5322Message({ from, to, subject, body });
  const extra = [];
  if (inReplyTo) extra.push("In-Reply-To: " + headerSafe(inReplyTo));
  if (references) extra.push("References: " + headerSafe(references));
  const payload = extra.length
    ? built.payload.replace("\r\nMIME-Version:", "\r\n" + extra.join("\r\n") + "\r\nMIME-Version:")
    : built.payload;
  return { payload, data: dotStuff(payload) + "\r\n.\r\n", messageId: built.messageId, subject: encodeSubject(subject) };
}

function smtpSendThreaded(env, message, options = {}) {
  const mail = resolveMailConfig(mappedMailEnv(env));
  const host = String(mail.smtp.host ?? "");
  const port = Number(mail.smtp.port ?? 465);
  const user = String(mail.smtp.user ?? "");
  const pass = String(mail.smtp.pass ?? "");
  const from = String(mail.smtp.from || user);
  if (!host || !user || !pass || !from) return Promise.resolve({ ok: false, code: "SMTP_NOT_CONFIGURED" });
  const mode = selectSmtpMode({ host, port, secure: mail.smtp.secure === true });
  const timeoutMs = options.timeoutMs ?? 15000;
  const built = buildThreadedPayload({
    from,
    to: message.to,
    subject: message.subject,
    body: message.body,
    inReplyTo: message.headers?.["In-Reply-To"] ?? message.inReplyTo,
    references: message.headers?.References ?? message.references,
  });

  return new Promise((resolve) => {
    let socket = null;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      try { socket?.destroy(); } catch {}
      resolve(result);
    };
    let buf = "";
    const replies = [];
    const waiters = [];
    const onData = (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        const idx = buf.indexOf("\r\n");
        if (idx < 0) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const match = /^(\d{3})([ -])/.exec(line);
        if (!match || match[2] !== " ") continue;
        const reply = { code: Number(match[1]) };
        if (waiters.length) waiters.shift()(reply);
        else replies.push(reply);
      }
    };
    const read = () => new Promise((res, rej) => {
      if (replies.length) return res(replies.shift());
      const timer = setTimeout(() => rej(Object.assign(new Error("SMTP_TIMEOUT"), { code: "SMTP_TIMEOUT" })), timeoutMs);
      waiters.push((reply) => { clearTimeout(timer); res(reply); });
    });
    const expect = async (codes) => {
      const reply = await read();
      if (!codes.includes(reply.code)) throw Object.assign(new Error("SMTP_REJECTED"), { code: "SMTP_REJECTED" });
    };
    const send = (line) => socket.write(line + "\r\n");
    const run = async () => {
      await expect([220]);
      send("EHLO darkstar.local");
      await expect([250]);
      if (mode === "starttls") {
        send("STARTTLS");
        await expect([220]);
        socket.removeListener("data", onData);
        const plain = socket;
        socket = await new Promise((res, rej) => {
          const upgraded = tls.connect({ socket: plain, servername: host, rejectUnauthorized: true }, () => res(upgraded));
          upgraded.once("error", rej);
        });
        socket.on("data", onData);
        socket.setTimeout(timeoutMs, () => finish({ ok: false, code: "SMTP_TIMEOUT" }));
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
      socket.write(built.data);
      await expect([250]);
      send("QUIT");
      finish({ ok: true, code: "SENT", messageId: built.messageId });
    };
    if (mode === "tls") socket = tls.connect({ host, port, servername: host, rejectUnauthorized: true });
    else socket = net.connect({ host, port });
    socket.on("data", onData);
    socket.setTimeout(timeoutMs, () => finish({ ok: false, code: "SMTP_TIMEOUT" }));
    socket.once("error", () => finish({ ok: false, code: "SMTP_UNAVAILABLE" }));
    run().catch(() => finish({ ok: false, code: "SMTP_REJECTED" }));
  });
}

async function defaultModelAdapter(request, env) {
  const providers = createFreeCloudProviders({ enableFreeCloud: true, env });
  const groq = await providers.groq.infer({ ...request, paid_fallback: false });
  if (groq?.ok) return { ...groq, provider: "groq", paid_fallback: false };
  const gemini = await providers.gemini.infer({ ...request, paid_fallback: false });
  if (gemini?.ok) return { ...gemini, provider: "gemini", paid_fallback: false };
  return { ok: false, code: gemini?.code || groq?.code || "MODEL_UNAVAILABLE", paid_fallback: false };
}

function outputText(result) {
  const output = result?.output ?? result?.text ?? "";
  if (typeof output === "string") return output.trim();
  if (output && typeof output === "object") {
    if (typeof output.text === "string") return output.text.trim();
    if (typeof output.content === "string") return output.content.trim();
  }
  return "";
}

export async function runCloudMailCycle(options = {}) {
  const env = options.env ?? process.env;
  const dryRun = options.dryRun === true;
  const dataDir = path.resolve(options.dataDir ?? path.join(MODULE_DIR, "data"));
  const stateFile = path.resolve(options.stateFile ?? path.join(dataDir, "processed-mail-state.json"));
  const maxMessages = Number.isInteger(options.maxMessages) && options.maxMessages > 0 ? options.maxMessages : 10;
  const logs = [];
  const log = (line) => {
    const safe = redactSecrets(String(line), env);
    logs.push(safe);
    if (typeof options.log === "function") options.log(safe);
  };

  const summary = {
    ok: true,
    dry_run: dryRun,
    paid_fallback: false,
    fetched: 0,
    replied: 0,
    ignored: 0,
    duplicates: 0,
    errors: [],
    actions: [],
    logs,
  };

  try {
    const allowed = new Set(parseAllowedSenders(env));
    const self = mailUserFromEnv(env);
    const state = readState(stateFile);
    const seen = new Set(state.ids);
    const persona = loadPersona({ personaDir: options.personaDir, dataDir });
    const sessions = options.sessionStore ?? new SessionStore({ dataDir });

    let messages = [];
    if (typeof options.imapClient === "function") messages = await options.imapClient({ maxMessages });
    else if (options.imapClient && typeof options.imapClient.fetchUnseenMessages === "function") {
      messages = await options.imapClient.fetchUnseenMessages({ maxMessages });
    } else {
      const mail = resolveMailConfig(mappedMailEnv(env));
      messages = await fetchUnseenMessages({
        host: mail.imap.host,
        port: mail.imap.port,
        user: mail.imap.user,
        pass: mail.imap.pass,
        maxMessages,
      });
    }
    messages = Array.isArray(messages) ? messages.slice(0, maxMessages) : [];
    summary.fetched = messages.length;

    const newly = [];
    for (const message of messages) {
      const from = normalizeEmail(message.fromAddress || extractEmailAddress(message.from || ""));
      const key = messageKey(message);
      if (self && from === self) {
        summary.ignored += 1;
        summary.actions.push({ key, action: "ignored_self" });
        continue;
      }
      if (!allowed.has(from)) {
        summary.ignored += 1;
        summary.actions.push({ key, action: "ignored_not_allowed" });
        continue;
      }
      if (seen.has(key)) {
        summary.duplicates += 1;
        summary.actions.push({ key, action: "duplicate" });
        continue;
      }

      const threadRoot = (message.references && message.references[0]) || message.inReplyTo || message.messageId || key;
      const sessionId = sessionIdFor(from, threadRoot);
      const history = sessions.get(sessionId, { limit: 20 })?.entries ?? [];
      const prompt = buildPrompt(persona, history, message);
      const adapter = options.modelAdapter ?? ((request) => defaultModelAdapter(request, env));
      const modelResult = await adapter({ prompt, paid_fallback: false });
      if (modelResult && modelResult.paid_fallback === true) {
        summary.errors.push("PAID_FALLBACK_REJECTED");
        summary.actions.push({ key, action: "paid_fallback_rejected" });
        continue;
      }
      const reply = outputText(modelResult);
      if (!modelResult?.ok || !reply) {
        summary.errors.push(redactSecrets(String(modelResult?.code ?? "MODEL_UNAVAILABLE"), env));
        summary.actions.push({ key, action: "model_failed" });
        continue;
      }

      const thread = buildThreadHeaders(message);
      const subject = replySubject(message.subject);
      const outbound = {
        to: from,
        subject,
        body: reply,
        inReplyTo: thread["In-Reply-To"],
        references: thread.References,
        headers: thread,
        paid_fallback: false,
      };

      if (!dryRun) {
        let sent;
        if (typeof options.mailSender === "function") sent = await options.mailSender(outbound);
        else sent = await smtpSendThreaded(env, outbound);
        if (!sent?.ok) {
          summary.errors.push(redactSecrets(String(sent?.code ?? "SEND_FAILED"), env));
          summary.actions.push({ key, action: "send_failed" });
          continue;
        }
        sessions.append(sessionId, { role: "user", content: String(message.body ?? "") });
        sessions.append(sessionId, { role: "assistant", content: reply, model_used: String(modelResult.provider ?? modelResult.model ?? "") });
        seen.add(key);
        newly.push(key);
      }

      summary.replied += 1;
      summary.actions.push({
        key,
        action: dryRun ? "dry_run_reply" : "replied",
        to: from,
        subject,
        sessionId,
        inReplyTo: thread["In-Reply-To"],
        references: thread.References,
        paid_fallback: false,
      });
    }

    if (!dryRun && newly.length) writeStateAtomic(stateFile, [...state.ids, ...newly]);
    summary.state_written = !dryRun && newly.length > 0;
    log("cycle complete replied=" + summary.replied);
    return redactSecrets(summary, env);
  } catch (err) {
    summary.ok = false;
    summary.errors.push(redactSecrets(String(err?.code ?? err?.message ?? "CYCLE_FAILED"), env));
    return redactSecrets(summary, env);
  }
}

function parseArgs(argv) {
  const out = { dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") out.dryRun = true;
    else if (arg === "--state-file") out.stateFile = argv[++i];
    else if (arg === "--data-dir") out.dataDir = argv[++i];
    else if (arg === "--persona-dir") out.personaDir = argv[++i];
    else if (arg === "--max-messages") out.maxMessages = Number(argv[++i]);
  }
  return out;
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const result = await runCloudMailCycle(parseArgs(process.argv.slice(2)));
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  if (!result.ok) process.exitCode = 1;
}

// Referenced so the existing sender stays the delegated transport contract.
void sendEmail;
