// 🌑 darkstar-cloud-runner — 電話秘書待回信 Email 工作者（預設 dry-run）
// 絕不在未取得開創者明確授權時寄信；真實 SMTP 寄送：NOT VERIFIED。paid_fallback: false。

export const PAID_FALLBACK = false;
export const SENDER_EMAIL = "lingyihao7@gmail.com";
export const REPLY_MODE = "email_only";
export const LIVE_SMTP_STATUS = "NOT VERIFIED";

const SECRET_PATTERNS = [
  new RegExp(["AI", "za"].join("") + "[0-9A-Za-z_-]{10,}", "g"),
  new RegExp("\\b" + ["s", "k-"].join("") + "[0-9A-Za-z_-]{8,}", "g"),
  new RegExp(["gh", "p_"].join("") + "[0-9A-Za-z]{8,}", "g"),
  new RegExp(["xo", "x"].join("") + "[abp]-" + "[0-9A-Za-z-]{8,}", "g"),
  new RegExp(["Bea", "rer"].join("") + "\\s+\\S+", "g"),
  new RegExp(["-----", "BEGIN"].join("") + "[\\s\\S]*?" + ["-----", "END"].join("") + "[A-Z ]*-----", "g"),
  /(smtp[_ -]?(?:pass(?:word)?|pwd)|password|passwd|密碼|應用程式密碼)\s*[:=：]\s*\S+/gi,
];

export function scrubSecrets(value) {
  let s = typeof value === "string" ? value : value == null ? "" : String(value);
  for (const re of SECRET_PATTERNS) s = s.replace(re, "[已移除敏感字串]");
  return s;
}

const ESCALATION_CUES = [
  ["簽約", /簽約|簽合約|簽署/],
  ["合約", /合約|契約|contract/i],
  ["報價", /報價|quote|quotation/i],
  ["金額", /金額|價格|費用|多少錢/],
  ["付款", /付款|payment|invoice/i],
  ["匯款", /匯款|轉帳/],
  ["法律", /法律|訴訟|律師|legal|lawyer/i],
  ["緊急", /緊急|立刻|馬上|urgent|emergency/i],
  ["保證", /保證|擔保/],
  ["賠償", /賠償/],
  ["授權費", /授權費/],
  ["投資", /投資/],
];

function textOf(item) {
  const i = item && typeof item === "object" ? item : {};
  return [i.message, i.needs, i.issueToResolve, i.callerName, i.darkstarAssessment, i.purpose, i.details]
    .map((v) => (typeof v === "string" ? v : ""))
    .join(" ");
}

export function evaluateIntakeEscalation(item) {
  const i = item && typeof item === "object" ? item : {};
  const reasons = [];
  if (i.needsImmediateCallback === true || i.needs_immediate_callback === true) reasons.push("需要立即回電");
  if (i.category === "urgent") reasons.push("來電分類為緊急");
  const hay = textOf(i);
  for (const [label, re] of ESCALATION_CUES) if (re.test(hay) && !reasons.includes(label)) reasons.push("提及「" + label + "」");
  if (reasons.length) {
    return { escalate: true, status: "needs_founder_review", reason: "需開創者親自確認：" + reasons.join("、"), paid_fallback: false };
  }
  return { escalate: false, status: "ready_for_darkstar_reply", reason: "", paid_fallback: false };
}

function isValidEmail(v) {
  return typeof v === "string" && /^[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(v.trim().toLowerCase());
}

function clean(v, max = 2000) {
  const s = scrubSecrets(typeof v === "string" ? v : "").trim();
  const t = s === "未提供" ? "" : s;
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

const GUARDRAIL_NOTE =
  "本信件由 AIVAULT 暗星秘書協助初步回覆與資料整理，不代表開創者簽署合約、承諾金額、報價或任何法律義務；正式合作與報價將由開創者親自確認。";

export function buildDarkstarAutoReplyEmail(item) {
  const i = item && typeof item === "object" ? item : {};
  const to = typeof i.callerEmail === "string" ? i.callerEmail.trim().toLowerCase() : typeof i.caller_email === "string" ? i.caller_email.trim().toLowerCase() : "";
  if (!isValidEmail(to)) {
    return { ok: false, code: "INVALID_CALLER_EMAIL", no_unauthorized_commitments: true, paid_fallback: false, liveSmtpStatus: LIVE_SMTP_STATUS };
  }
  const name = clean(i.callerName || i.caller_name, 120);
  const message = clean(i.message);
  const needs = clean(i.needs);
  const issue = clean(i.issueToResolve || i.issue_to_resolve);
  const taipei = clean(i.taipeiTimestamp || i.taipei_timestamp || i.taipeiTime, 20) || "時間未提供";
  const topic = (needs || issue || message || "來電留言").replace(/[\r\n]+/g, " ").slice(0, 30);
  const subject = "【AIVAULT 暗星秘書回覆】關於您的來電留言：" + topic;
  const body = [
    name ? name + " 您好：" : "您好：",
    "",
    "感謝您來電 AIVAULT 電話秘書。暗星已完整記錄您的來電留言，並已轉呈 AIVAULT 開創者。",
    "",
    "【您的來電資料整理】",
    "來電時間：" + taipei + "（台北時間）",
    "留言內容：" + (message || "（未提供）"),
    "需求：" + (needs || "（未提供）"),
    "需要解決的事情：" + (issue || "（未提供）"),
    "",
    "開創者會在確認內容後，視需要親自與您聯繫。若以上整理有需要補充或更正之處，歡迎直接回覆本信告知。",
    "",
    GUARDRAIL_NOTE,
    "",
    "AIVAULT 暗星秘書",
  ].join("\n");
  return {
    ok: true,
    from: SENDER_EMAIL,
    to,
    subject: scrubSecrets(subject),
    body: scrubSecrets(body),
    replyMode: REPLY_MODE,
    no_unauthorized_commitments: true,
    paid_fallback: false,
    liveSmtpStatus: LIVE_SMTP_STATUS,
    isDemo: i.isDemo === true || i.is_demo === true,
  };
}

function normalizeEndpoint(endpoint) {
  const s = typeof endpoint === "string" ? endpoint.trim().replace(/\/+$/, "") : "";
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol === "https:") return s;
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) return s;
  } catch {
    return "";
  }
  return "";
}


// ---------- Gmail SMTP 寄信 adapter（零依賴，Node tls/net；socketFactory 可注入以離線測試） ----------
export const GMAIL_SMTP_HOST = "smtp.gmail.com";

function isEmailAddr(v) {
  return typeof v === "string" && /^[^\s@<>\r\n]+@[^\s@<>\r\n]+\.[^\s@<>\r\n]+$/.test(v.trim());
}

function sanitizeHeaderValue(v) {
  return String(v == null ? "" : v).replace(/[\r\n]+/g, " ").trim();
}

function encodeHeaderWord(v) {
  const s = sanitizeHeaderValue(v);
  return /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + Buffer.from(s, "utf8").toString("base64") + "?=";
}

function dotStuff(body) {
  return String(body).replace(/\r?\n/g, "\r\n").split("\r\n").map((line) => (line.startsWith(".") ? "." + line : line)).join("\r\n");
}

export function buildSmtpMessage({ from, to, subject, body }) {
  const b64 = Buffer.from(String(body || ""), "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
  return [
    "From: " + sanitizeHeaderValue(from),
    "To: " + sanitizeHeaderValue(to),
    "Subject: " + encodeHeaderWord(subject),
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "Date: " + new Date().toUTCString(),
    "",
    b64,
  ].join("\r\n");
}

async function defaultSocketFactory({ host, port, secure }) {
  if (secure) {
    const tls = await import("node:tls");
    return tls.connect({ host, port, servername: host });
  }
  const net = await import("node:net");
  return net.connect({ host, port });
}

async function upgradeToTls(socket, host) {
  const tls = await import("node:tls");
  return new Promise((resolve, reject) => {
    const s = tls.connect({ socket, servername: host }, () => resolve(s));
    s.on("error", reject);
  });
}

function createLineReader(socket) {
  let buffer = "";
  const waiters = [];
  const lines = [];
  const flush = () => {
    while (waiters.length && lines.length) waiters.shift()(lines.shift());
  };
  const onData = (chunk) => {
    buffer += chunk.toString("utf8");
    let idx;
    while ((idx = buffer.indexOf("\r\n")) >= 0) {
      lines.push(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
    }
    flush();
  };
  socket.on("data", onData);
  return {
    detach: () => socket.off("data", onData),
    async readResponse(timeoutMs = 15000) {
      const collected = [];
      for (;;) {
        const line = lines.length ? lines.shift() : await new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error("SMTP_TIMEOUT")), timeoutMs);
          waiters.push((l) => {
            clearTimeout(t);
            resolve(l);
          });
        });
        collected.push(line);
        if (/^\d{3} /.test(line)) break;
      }
      return { code: Number(collected[collected.length - 1].slice(0, 3)), lines: collected };
    },
  };
}

export function createGmailSmtpSender({ user = SENDER_EMAIL, pass, host = GMAIL_SMTP_HOST, port = 465, secure, socketFactory, timeoutMs = 15000 } = {}) {
  const useSecure = typeof secure === "boolean" ? secure : Number(port) === 465;
  const sender = async (mail = {}) => {
    const fail = (code) => ({ ok: false, code, liveSmtpStatus: LIVE_SMTP_STATUS, paid_fallback: false });
    if (!isEmailAddr(user)) return fail("INVALID_SMTP_USER");
    if (typeof pass !== "string" || !pass) return fail("SMTP_PASS_NOT_CONFIGURED");
    if (![465, 587].includes(Number(port))) return fail("INVALID_SMTP_PORT");
    const from = mail.from || user;
    const to = mail.to;
    if (!isEmailAddr(from) || !isEmailAddr(to)) return fail("INVALID_ADDRESS");
    const factory = typeof socketFactory === "function" ? socketFactory : defaultSocketFactory;
    let socket;
    try {
      socket = await factory({ host, port: Number(port), secure: useSecure });
    } catch {
      return fail("SMTP_CONNECT_FAILED");
    }
    let reader = createLineReader(socket);
    const cmd = async (line, expect) => {
      if (line !== null) socket.write(line + "\r\n");
      const r = await reader.readResponse(timeoutMs);
      if (!expect.includes(r.code)) {
        const e = new Error("SMTP_UNEXPECTED_REPLY");
        e.smtpCode = r.code;
        throw e;
      }
      return r;
    };
    try {
      await new Promise((resolve, reject) => {
        if (socket.readyState === "open" || socket.connecting === false) return resolve();
        socket.once(useSecure ? "secureConnect" : "connect", resolve);
        socket.once("error", reject);
      });
      await cmd(null, [220]);
      await cmd("EHLO aivault-darkstar-runner", [250]);
      if (!useSecure) {
        await cmd("STARTTLS", [220]);
        reader.detach();
        socket = await upgradeToTls(socket, host);
        reader = createLineReader(socket);
        await cmd("EHLO aivault-darkstar-runner", [250]);
      }
      await cmd("AUTH LOGIN", [334]);
      await cmd(Buffer.from(String(user), "utf8").toString("base64"), [334]);
      await cmd(Buffer.from(pass, "utf8").toString("base64"), [235]);
      await cmd("MAIL FROM:<" + sanitizeHeaderValue(from) + ">", [250]);
      await cmd("RCPT TO:<" + sanitizeHeaderValue(to) + ">", [250, 251]);
      await cmd("DATA", [354]);
      socket.write(dotStuff(buildSmtpMessage({ from, to, subject: mail.subject, body: mail.body })) + "\r\n.\r\n");
      await cmd(null, [250]);
      try {
        socket.write("QUIT\r\n");
      } catch {
        // ignore
      }
      return { ok: true, liveSmtpStatus: LIVE_SMTP_STATUS, paid_fallback: false };
    } catch (error) {
      return { ok: false, code: error && error.message === "SMTP_TIMEOUT" ? "SMTP_TIMEOUT" : "SMTP_SEND_FAILED", smtpCode: error && error.smtpCode, liveSmtpStatus: LIVE_SMTP_STATUS, paid_fallback: false };
    } finally {
      try {
        socket.end();
      } catch {
        // ignore
      }
    }
  };
  return sender;
}

export async function runDarkstarIntakeMailer(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const env = opts.env && typeof opts.env === "object" ? opts.env : {};
  const dryRun = opts.dryRun !== false;
  const endpoint = normalizeEndpoint(opts.endpoint || env.DARKSTAR_INTAKE_ENDPOINT);
  const runnerToken = typeof opts.runnerToken === "string" && opts.runnerToken ? opts.runnerToken : typeof env.DARKSTAR_RUNNER_TOKEN === "string" ? env.DARKSTAR_RUNNER_TOKEN : "";
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : globalThis.fetch;
  const base = { dryRun, sender: SENDER_EMAIL, replyMode: REPLY_MODE, liveSmtpStatus: LIVE_SMTP_STATUS, paid_fallback: false };

  let smtpSender = opts.smtpSender;
  if (!dryRun && env.ALLOW_LIVE_SEND === "true" && opts.explicitFounderAuthorized === true && typeof smtpSender !== "function") {
    const pass = typeof env.DARKSTAR_SMTP_PASS === "string" ? env.DARKSTAR_SMTP_PASS : "";
    if (!pass) {
      return { ...base, ok: false, code: "LIVE_SEND_BLOCKED_FAIL_CLOSED", reason: "SMTP_PASS_NOT_CONFIGURED", message: "未設定 DARKSTAR_SMTP_PASS，已拒絕真實寄送。", sent: 0 };
    }
    smtpSender = createGmailSmtpSender({ pass, socketFactory: opts.socketFactory });
  }
  if (!dryRun) {
    const allowed = env.ALLOW_LIVE_SEND === "true" && opts.explicitFounderAuthorized === true && typeof smtpSender === "function";
    if (!allowed) {
      return { ...base, ok: false, code: "LIVE_SEND_BLOCKED_FAIL_CLOSED", message: "未同時具備 ALLOW_LIVE_SEND=true、開創者明確授權與寄信函式，已拒絕真實寄送。", sent: 0 };
    }
  }
  if (!endpoint) return { ...base, ok: false, code: "ENDPOINT_NOT_CONFIGURED", status: "NOT VERIFIED", items: [] };
  if (!runnerToken) return { ...base, ok: false, code: "RUNNER_TOKEN_NOT_CONFIGURED", items: [] };
  if (typeof fetchImpl !== "function") return { ...base, ok: false, code: "FETCH_UNAVAILABLE", items: [] };

  let pending;
  try {
    const res = await fetchImpl(endpoint + "/intake/pending", { method: "GET", headers: { "X-Darkstar-Runner-Token": runnerToken } });
    const status = res && typeof res.status === "number" ? res.status : 0;
    if (status < 200 || status >= 300) return { ...base, ok: false, code: "PENDING_FETCH_FAILED", httpStatus: status, items: [] };
    pending = await res.json();
  } catch {
    return { ...base, ok: false, code: "PENDING_FETCH_FAILED", items: [] };
  }
  const items = Array.isArray(pending && pending.items) ? pending.items : [];
  const report = [];
  let sent = 0;
  let escalated = 0;

  const mark = async (id, payload) => {
    const res = await fetchImpl(endpoint + "/intake/" + encodeURIComponent(id) + "/mark-replied", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Darkstar-Runner-Token": runnerToken },
      body: JSON.stringify(payload),
    });
    return res && typeof res.status === "number" ? res.status : 0;
  };

  for (const item of items) {
    const id = item && (item.id || item.sourceCallId || item.source_call_id);
    const esc = evaluateIntakeEscalation(item);
    if (esc.escalate) {
      escalated++;
      const entry = { id, action: "needs_founder_review", escalationReason: esc.reason, sent: false };
      if (!dryRun && id) {
        try {
          entry.markStatus = await mark(id, { status: "needs_founder_review", escalationReason: esc.reason });
        } catch {
          entry.markStatus = 0;
        }
      }
      report.push(entry);
      continue;
    }
    const draft = buildDarkstarAutoReplyEmail(item);
    if (!draft.ok) {
      report.push({ id, action: "skipped", reason: draft.code, sent: false });
      continue;
    }
    if (dryRun) {
      report.push({ id, action: "dry_run_preview", preview: { from: draft.from, to: draft.to, subject: draft.subject, body: draft.body }, sent: false });
      continue;
    }
    let ok = false;
    try {
      const r = await smtpSender({ from: draft.from, to: draft.to, subject: draft.subject, body: draft.body });
      ok = !r || r.ok !== false;
    } catch {
      ok = false;
    }
    if (ok) {
      sent++;
      let markStatus = 0;
      try {
        markStatus = await mark(id, { status: "sent_confirmed", darkstarReplySubject: draft.subject, darkstarReplyBody: draft.body });
      } catch {
        markStatus = 0;
      }
      report.push({ id, action: "sent", sent: true, markStatus });
    } else {
      report.push({ id, action: "send_failed", sent: false });
    }
  }
  return { ...base, ok: true, count: items.length, sent, escalated, report };
}

async function cli() {
  const args = globalThis.process && Array.isArray(globalThis.process.argv) ? globalThis.process.argv.slice(2) : [];
  const env = (globalThis.process && globalThis.process.env) || {};
  const dryRun = !args.includes("--live");
  const result = await runDarkstarIntakeMailer({ env, dryRun });
  const safe = JSON.stringify(result, null, 2);
  console.log(safe);
}

const isDirectRun = (() => {
  try {
    const argv1 = globalThis.process && globalThis.process.argv && globalThis.process.argv[1];
    if (!argv1 || typeof import.meta.url !== "string") return false;
    return import.meta.url === new URL("file://" + argv1).href || import.meta.url.endsWith("/" + String(argv1).split("/").pop());
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  cli().catch(() => {
    console.log(JSON.stringify({ ok: false, code: "RUNNER_ERROR", paid_fallback: false }));
  });
}
