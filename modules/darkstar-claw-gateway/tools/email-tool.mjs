// Controlled email tool. Drafts stay on disk. Sending is off by default and always needs approval.
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import tls from "node:tls";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function smtpSend(env, message) {
  const host = String(env.DARKSTAR_SMTP_HOST ?? "");
  const port = Number(env.DARKSTAR_SMTP_PORT ?? 465);
  const user = String(env.DARKSTAR_SMTP_USER ?? "");
  const pass = String(env.DARKSTAR_SMTP_PASS ?? "");
  const from = String(env.DARKSTAR_EMAIL_FROM ?? user);
  if (!host || !user || !pass || !from) return Promise.resolve({ ok: false, code: "SMTP_NOT_CONFIGURED" });
  return new Promise((resolve) => {
    const socket = port === 465 ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    let buf = "";
    let step = 0;
    const lines = [
      "EHLO darkstar.local",
      "AUTH LOGIN",
      Buffer.from(user).toString("base64"),
      Buffer.from(pass).toString("base64"),
      "MAIL FROM:<" + from + ">",
      "RCPT TO:<" + message.to + ">",
      "DATA",
      "From: " + from + "\r\nTo: " + message.to + "\r\nSubject: " + message.subject + "\r\n\r\n" + message.body + "\r\n.",
      "QUIT",
    ];
    const fail = (code) => { try { socket.destroy(); } catch {} resolve({ ok: false, code }); };
    socket.setTimeout(15000, () => fail("SMTP_TIMEOUT"));
    socket.on("error", () => fail("SMTP_UNAVAILABLE"));
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (!buf.includes("\n")) return;
      const code = Number(buf.slice(0, 3));
      buf = "";
      if (code >= 400) return fail("SMTP_REJECTED");
      if (step >= lines.length) { socket.end(); resolve({ ok: true, code: "SENT" }); return; }
      socket.write(lines[step++] + "\r\n");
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
  else result = await smtpSend(options.env ?? process.env, message);
  if (!result?.ok) return { ok: false, code: result?.code ?? "SEND_FAILED", transportCalls: 1 };
  return { ok: true, code: "SENT", risk: "high", to, subject: message.subject, transportCalls: 1 };
}
