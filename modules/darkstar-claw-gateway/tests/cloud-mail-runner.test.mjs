import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  decodeRfc2047,
  decodeQuotedPrintable,
  decodeBase64Body,
  parseRfc822Message,
  parseSearchUnseenResponse,
  extractEmailAddress,
} from "../channels/imap-client.mjs";
import {
  runCloudMailCycle,
  replySubject,
  buildThreadHeaders,
  sessionIdFor,
  loadPersona,
} from "../cloud-mail-runner.mjs";
import { SessionStore } from "../session-store.mjs";

const CANARY_PASS = "SUPER_SECRET_PASS_12345";
const CANARY_KEY = "gsk_canary_secret_999";

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "darkstar-cloud-mail-"));
}

function envFor(extra = {}) {
  return {
    DARKSTAR_MAIL_USER: "darkstar@example.com",
    DARKSTAR_MAIL_PASS: CANARY_PASS,
    GROQ_API_KEY: CANARY_KEY,
    GEMINI_API_KEY: "gemini-canary-not-real",
    ...extra,
  };
}

function mail(partial) {
  return {
    from: "Owner <n_950143@hotmail.com>",
    fromAddress: "n_950143@hotmail.com",
    subject: "你好",
    body: "請回覆",
    messageId: "<one@example.com>",
    references: [],
    inReplyTo: "",
    date: "Sat, 26 Dec 2026 00:00:00 +0000",
    ...partial,
  };
}

test("allowlist accepts default sender and custom list, ignores others", async () => {
  const dir = tempDir();
  const sent = [];
  try {
    const result = await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      imapClient: async () => [
        mail({ messageId: "<a@example.com>" }),
        mail({ fromAddress: "stranger@example.com", from: "stranger@example.com", messageId: "<b@example.com>" }),
      ],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async (req) => {
        assert.equal(req.paid_fallback, false);
        return { ok: true, output: "收到", paid_fallback: false };
      },
    });
    assert.equal(result.paid_fallback, false);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, "n_950143@hotmail.com");
    assert.equal(result.ignored, 1);

    const sent2 = [];
    const custom = await runCloudMailCycle({
      env: envFor({ DARKSTAR_ALLOWED_SENDERS: "Friend@Example.com" }),
      dataDir: tempDir(),
      imapClient: async () => [
        mail({ fromAddress: "friend@example.com", messageId: "<c@example.com>" }),
        mail({ messageId: "<d@example.com>" }),
      ],
      mailSender: async (msg) => { sent2.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "好", paid_fallback: false }),
    });
    assert.equal(sent2.length, 1);
    assert.equal(sent2[0].to, "friend@example.com");
    assert.equal(custom.ignored, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("self-sent mail is ignored even if listed in allowlist", async () => {
  const dir = tempDir();
  const sent = [];
  try {
    const result = await runCloudMailCycle({
      env: envFor({ DARKSTAR_ALLOWED_SENDERS: "darkstar@example.com,n_950143@hotmail.com" }),
      dataDir: dir,
      imapClient: async () => [mail({ fromAddress: "DarkStar@example.com", messageId: "<self@example.com>" })],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "loop", paid_fallback: false }),
    });
    assert.equal(sent.length, 0);
    assert.equal(result.ignored, 1);
    assert.equal(result.actions[0].action, "ignored_self");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("duplicate Message-ID is not answered twice across cycles", async () => {
  const dir = tempDir();
  const sent = [];
  const stateFile = path.join(dir, "processed-mail-state.json");
  try {
    const opts = {
      env: envFor(),
      dataDir: dir,
      stateFile,
      imapClient: async () => [mail({ messageId: "<dup@example.com>" })],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "第一次", paid_fallback: false }),
    };
    const first = await runCloudMailCycle(opts);
    const second = await runCloudMailCycle(opts);
    assert.equal(first.replied, 1);
    assert.equal(second.duplicates, 1);
    assert.equal(sent.length, 1);
    const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    assert.deepEqual(state.ids, ["<dup@example.com>"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RFC 2047 Chinese subjects and body encodings decode", () => {
  const b64 = "=?UTF-8?B?" + Buffer.from("暗星來信").toString("base64") + "?=";
  assert.equal(decodeRfc2047(b64), "暗星來信");
  assert.equal(decodeRfc2047("=?UTF-8?Q?=E6=9A=97=E6=98=9F?="), "暗星");
  const left = "=?UTF-8?B?" + Buffer.from("暗").toString("base64") + "?=";
  const right = "=?UTF-8?Q?=E6=98=9F?=";
  assert.equal(decodeRfc2047(left + "\r\n " + right), "暗星");
  assert.equal(decodeQuotedPrintable("=E4=BD=A0=E5=A5=BD"), "你好");
  assert.equal(decodeBase64Body(Buffer.from("正文").toString("base64")), "正文");
  assert.equal(extractEmailAddress("\"Owner\" <N_950143@hotmail.com>"), "n_950143@hotmail.com");
  assert.deepEqual(parseSearchUnseenResponse("* SEARCH 1 3\r\nA1 OK\r\n"), [1, 3]);

  const qp = parseRfc822Message([
    "Subject: =?UTF-8?Q?=E6=B8=AC=E8=A9=A6?=",
    "From: n_950143@hotmail.com",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "=E5=85=A7=E6=96=87",
  ].join("\r\n"));
  assert.equal(qp.subject, "測試");
  assert.equal(qp.body, "內文");

  const boundary = "b1";
  const multi = parseRfc822Message([
    "Subject: multi",
    "From: n_950143@hotmail.com",
    "Content-Type: multipart/alternative; boundary=\"" + boundary + "\"",
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("純文字").toString("base64"),
    "--" + boundary,
    "Content-Type: text/html; charset=UTF-8",
    "",
    "<p>HTML</p>",
    "--" + boundary + "--",
    "",
  ].join("\r\n"));
  assert.equal(multi.body, "純文字");
});

test("reply threading sets In-Reply-To, References, and single Re:", async () => {
  const dir = tempDir();
  const sent = [];
  try {
    await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      imapClient: async () => [mail({ subject: "問題", messageId: "<root@example.com>", references: [] })],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "答", paid_fallback: false }),
    });
    assert.equal(sent[0].subject, "Re: 問題");
    assert.equal(sent[0].headers["In-Reply-To"], "<root@example.com>");
    assert.equal(sent[0].headers.References, "<root@example.com>");

    await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      imapClient: async () => [mail({
        subject: "Re: 問題",
        messageId: "<hop2@example.com>",
        references: ["<root@example.com>"],
        inReplyTo: "<root@example.com>",
      })],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "再答", paid_fallback: false }),
    });
    assert.equal(sent[1].subject, "Re: 問題");
    assert.equal(sent[1].headers["In-Reply-To"], "<hop2@example.com>");
    assert.equal(sent[1].headers.References, "<root@example.com> <hop2@example.com>");
    assert.equal(replySubject("RE: 問題"), "Re: 問題");
    assert.deepEqual(buildThreadHeaders({ messageId: "<x@y>", references: ["<a@b>"] }).References, "<a@b> <x@y>");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("persona files load and session store round-trips", async () => {
  const dir = tempDir();
  try {
    fs.writeFileSync(path.join(dir, "SOUL.md"), "SOUL_MARK");
    fs.writeFileSync(path.join(dir, "IDENTITY.md"), "IDENTITY_MARK");
    fs.writeFileSync(path.join(dir, "MEMORY.md"), "MEMORY_MARK");
    const persona = loadPersona({ personaDir: dir });
    assert.match(persona.soul, /SOUL_MARK/);
    assert.match(persona.identity, /IDENTITY_MARK/);
    assert.match(persona.memory, /MEMORY_MARK/);
    const missing = loadPersona({ personaDir: path.join(dir, "absent"), dataDir: path.join(dir, "absent") });
    assert.equal(typeof missing.identity, "string");

    let prompt = "";
    await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      personaDir: dir,
      imapClient: async () => [mail({ messageId: "<sess@example.com>", body: "使用者問題" })],
      mailSender: async () => ({ ok: true }),
      modelAdapter: async (req) => {
        prompt = req.prompt;
        assert.equal(req.paid_fallback, false);
        return { ok: true, output: "助理回答", paid_fallback: false };
      },
    });
    assert.match(prompt, /SOUL_MARK/);
    assert.match(prompt, /IDENTITY_MARK/);
    assert.match(prompt, /MEMORY_MARK/);
    const sid = sessionIdFor("n_950143@hotmail.com", "<sess@example.com>");
    assert.match(sid, /^[a-zA-Z0-9_-]{1,64}$/);
    const store = new SessionStore({ dataDir: dir });
    const got = store.get(sid);
    assert.equal(got.entries[0].content, "使用者問題");
    assert.equal(got.entries[1].content, "助理回答");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("dry-run sends nothing and leaves state untouched", async () => {
  const dir = tempDir();
  const stateFile = path.join(dir, "processed-mail-state.json");
  fs.writeFileSync(stateFile, JSON.stringify({ ids: ["<old@example.com>"] }));
  const before = fs.readFileSync(stateFile, "utf8");
  const sent = [];
  try {
    const result = await runCloudMailCycle({
      dryRun: true,
      env: envFor(),
      dataDir: dir,
      stateFile,
      imapClient: async () => [mail({ messageId: "<dry@example.com>" })],
      mailSender: async (msg) => { sent.push(msg); return { ok: true }; },
      modelAdapter: async () => ({ ok: true, output: "草稿", paid_fallback: false }),
    });
    assert.equal(result.dry_run, true);
    assert.equal(sent.length, 0);
    assert.equal(fs.readFileSync(stateFile, "utf8"), before);
    assert.equal(result.state_written, false);
    const sessions = path.join(dir, "sessions");
    assert.equal(fs.existsSync(sessions), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("canary secrets never appear in logs, summary, or errors", async () => {
  const dir = tempDir();
  const logs = [];
  try {
    const result = await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      log: (line) => logs.push(String(line)),
      imapClient: async () => { throw Object.assign(new Error("login failed " + CANARY_PASS + " " + CANARY_KEY), { code: "IMAP_LOGIN_FAILED" }); },
      mailSender: async () => ({ ok: true }),
      modelAdapter: async () => ({ ok: true, output: "x", paid_fallback: false }),
    });
    const blob = JSON.stringify(result) + logs.join("\n");
    assert.equal(blob.includes(CANARY_PASS), false);
    assert.equal(blob.includes(CANARY_KEY), false);
    assert.equal(result.paid_fallback, false);

    const result2 = await runCloudMailCycle({
      env: envFor(),
      dataDir: dir,
      log: (line) => logs.push(String(line)),
      imapClient: async () => [mail({ messageId: "<sec@example.com>", body: "hello " + CANARY_PASS })],
      mailSender: async () => ({ ok: false, code: "SMTP_AUTH_FAILED " + CANARY_PASS }),
      modelAdapter: async () => ({ ok: false, code: "PROVIDER " + CANARY_KEY, paid_fallback: false }),
    });
    const blob2 = JSON.stringify(result2) + logs.join("\n");
    assert.equal(blob2.includes(CANARY_PASS), false);
    assert.equal(blob2.includes(CANARY_KEY), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
