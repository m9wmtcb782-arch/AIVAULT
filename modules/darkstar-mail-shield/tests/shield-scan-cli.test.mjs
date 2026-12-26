import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Duplex } from "node:stream";
import {
  createReadOnlyImapClient,
  parseRawRfc822ForShield,
  parseCliArgs,
  resolveImapConfig,
  runShieldScan,
  main,
} from "../shield-scan-cli.mjs";

const PASS = "CANARY_GMAIL_PASS_16";
const KEY = "gsk_canary_cli_secret_777";
const PRIVATE_BODY = "PRIVATE_FULL_BODY_DO_NOT_WRITE_TO_DISK_987654321";

function encoded(text) {
  return "=?UTF-8?B?" + Buffer.from(text, "utf8").toString("base64") + "?=";
}

function rawMail({ id = "1", from = "ming@example.com", subject = "明天會議資料", body = "討論重點", attachment = "", auth = "mx.google.com; spf=pass; dkim=pass; dmarc=pass" } = {}) {
  const headers = [
    "From: " + from,
    "To: reader@example.com",
    "Subject: " + encoded(subject),
    "Message-ID: <mail-" + id + "@example.com>",
    "Date: Sat, 26 Dec 2026 10:00:00 +0800",
    "Authentication-Results: " + auth,
    "MIME-Version: 1.0",
  ];
  if (!attachment) {
    return headers.concat([
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(body, "utf8").toString("base64"),
      "",
    ]).join("\r\n");
  }
  return headers.concat([
    'Content-Type: multipart/mixed; boundary="outer"',
    "",
    "--outer",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(body, "utf8").toString("base64"),
    "--outer",
    'Content-Type: application/octet-stream; name="' + attachment + '"',
    'Content-Disposition: attachment; filename="' + attachment + '"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("attachment bytes").toString("base64"),
    "--outer--",
    "",
  ]).join("\r\n");
}

function fakeServer(messages, { authFail = false, hang = false } = {}) {
  const commands = [];
  let socket;
  let connection;
  const socketFactory = (options) => {
    connection = options;
    socket = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        const text = chunk.toString("utf8");
        for (const line of text.split("\r\n").filter(Boolean)) {
          commands.push(line);
          handle(line);
        }
        callback();
      },
    });
    const send = (data) => {
      if (!socket.destroyed) socket.push(Buffer.isBuffer(data) ? data : Buffer.from(data));
    };
    function handle(line) {
      if (hang) return;
      const space = line.indexOf(" ");
      const tag = line.slice(0, space);
      const cmd = line.slice(space + 1);
      if (cmd.startsWith("LOGIN ")) {
        send(authFail ? tag + " NO authentication failed " + PASS + "\r\n" : tag + " OK logged in\r\n");
      } else if (cmd === "EXAMINE INBOX") {
        send("* " + messages.length + " EXISTS\r\n" + tag + " OK [READ-ONLY] EXAMINE completed\r\n");
      } else if (cmd === "UID SEARCH ALL" || cmd === "UID SEARCH UNSEEN") {
        const selected = messages.filter((m) => cmd.endsWith("ALL") || !(m.flags || []).includes("\\Seen"));
        send("* SEARCH" + selected.map((m) => " " + m.uid).join("") + "\r\n" + tag + " OK SEARCH completed\r\n");
      } else if (/^UID FETCH \d+ /.test(cmd)) {
        const uid = Number(cmd.split(" ")[2]);
        const index = messages.findIndex((m) => m.uid === uid);
        const message = messages[index];
        const body = Buffer.from(message.raw, "utf8");
        const response = Buffer.concat([
          Buffer.from("* " + (index + 1) + " FETCH (UID " + uid + " BODY[] {" + body.length + "}\r\n"),
          body,
          Buffer.from(" FLAGS (" + (message.flags || []).join(" ") + "))\r\n" + tag + " OK FETCH completed\r\n"),
        ]);
        // Deliver fragmented chunks to exercise literal and line reassembly.
        for (let i = 0; i < response.length; i += 17) send(response.subarray(i, i + 17));
      } else if (cmd === "LOGOUT") {
        send("* BYE logging out\r\n" + tag + " OK LOGOUT completed\r\n");
      } else {
        send(tag + " BAD unsupported\r\n");
      }
    }
    setImmediate(() => send("* OK IMAP4rev1 ready\r\n"));
    return socket;
  };
  return {
    commands,
    socketFactory,
    get socket() { return socket; },
    get connection() { return connection; },
  };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "shield-scan-cli-"));
}

function fixtures() {
  return [
    { uid: 1, raw: rawMail({ id: "1", from: "notice@installment.example", subject: "解除分期通知", body: "請立即匯款解除分期。" }) },
    { uid: 2, raw: rawMail({ id: "2", from: "security@login-check.example", subject: "帳號安全驗證", body: "請立即登入 https://bit.ly/fake", auth: "mx.google.com; spf=fail; dkim=fail; dmarc=fail" }) },
    { uid: 3, raw: rawMail({ id: "3", from: "invoice@billing.example", subject: "電子發票", body: "請下載附件。", attachment: "invoice.pdf.exe" }) },
    { uid: 4, raw: rawMail({ id: "4", from: "einvoice@einvoice.nat.gov.tw", subject: "電子發票通知", body: "您有一張新的電子發票。" }) },
  ];
}

function factoryFor(server) {
  return (config) => createReadOnlyImapClient(config, { socketFactory: server.socketFactory });
}

function env(extra = {}) {
  return { DARKSTAR_MAIL_USER: "reader@example.com", DARKSTAR_MAIL_PASS: PASS, ...extra };
}

function capture() {
  const lines = [];
  return {
    lines,
    logger: { log: (line) => lines.push(String(line)), error: (line) => lines.push(String(line)) },
    stream: { write: (line) => { lines.push(String(line)); return true; } },
  };
}

test("RFC 822 parser decodes Chinese subjects, multipart bodies, and attachment names", () => {
  const qpSubject = "=?UTF-8?Q?=E5=8F=B0=E7=81=A3_=E9=80=9A=E7=9F=A5?=";
  const raw = [
    "From: " + encoded("王小明") + " <ming@example.com>",
    "Reply-To: reply@example.com",
    "Subject: " + encoded("電子發票") + "\r\n " + qpSubject,
    "Message-ID: <mime-1@example.com>",
    "Authentication-Results: mx.google.com; spf=pass; dkim=pass; dmarc=pass",
    'Content-Type: multipart/mixed; boundary="mixed"',
    "",
    "--mixed",
    'Content-Type: multipart/alternative; boundary="alt"',
    "",
    "--alt",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "=E4=BD=A0=E5=A5=BD=20=\r\nworld",
    "--alt",
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("<p>HTML 內容 https://bit.ly/test</p>").toString("base64"),
    "--alt--",
    "--mixed",
    "Content-Type: application/pdf",
    "Content-Disposition: attachment; filename*=UTF-8''%E8%99%9B%E5%81%87.pdf.exe",
    "Content-Transfer-Encoding: base64",
    "",
    "QUJD",
    "--mixed",
    'Content-Type: application/zip; name="' + encoded("壓縮檔.zip") + '"',
    "",
    "QUJD",
    "--mixed--",
    "",
  ].join("\r\n");
  const parsed = parseRawRfc822ForShield(Buffer.from(raw), { uid: 9, flags: [] });
  assert.equal(parsed.uid, 9);
  assert.equal(parsed.subject, "電子發票台灣 通知");
  assert.equal(parsed.from, "王小明 <ming@example.com>");
  assert.equal(parsed.replyTo, "reply@example.com");
  assert.equal(parsed.messageId, "<mime-1@example.com>");
  assert.equal(parsed.body, "你好 world");
  assert.equal(parsed.html.includes("HTML 內容"), true);
  assert.deepEqual(parsed.attachments, ["虛假.pdf.exe", "壓縮檔.zip"]);
});

test("IMAP client uses only read-only commands and fetches the latest messages", async () => {
  const server = fakeServer([
    ...fixtures(),
    { uid: 5, raw: rawMail({ id: "5" }), flags: ["\\Seen"] },
  ]);
  const client = createReadOnlyImapClient({ user: "reader@example.com", password: PASS }, { socketFactory: server.socketFactory });
  await client.connect();
  const messages = await client.fetchMessages({ maxMessages: 2, unseenOnly: true });
  await client.logout();

  assert.deepEqual(messages.map((m) => m.uid), [3, 4]);
  assert.equal(server.connection.host, "imap.gmail.com");
  assert.equal(server.connection.port, 993);
  assert.equal(server.connection.rejectUnauthorized, true);
  const sent = server.commands.map((line) => line.slice(line.indexOf(" ") + 1));
  assert.deepEqual(sent, [
    'LOGIN "reader@example.com" "' + PASS + '"',
    "EXAMINE INBOX",
    "UID SEARCH UNSEEN",
    "UID FETCH 3 (UID FLAGS BODY.PEEK[])",
    "UID FETCH 4 (UID FLAGS BODY.PEEK[])",
    "LOGOUT",
  ]);
  for (const command of sent) {
    assert.equal(/\b(?:SELECT|STORE|EXPUNGE|DELETE|MOVE)\b/i.test(command), false, command);
    assert.equal(command.includes("\\Seen"), false);
    assert.equal(/\bBODY\[/i.test(command), false);
  }
  assert.equal(server.socket.destroyed, true);
});

test("IMAP authentication failure hides credentials and destroys the socket", async () => {
  const server = fakeServer([], { authFail: true });
  const client = createReadOnlyImapClient({ user: "reader@example.com", password: PASS }, { socketFactory: server.socketFactory });
  await assert.rejects(client.connect(), (error) => {
    assert.match(error.message, /LOGIN/);
    assert.equal(error.message.includes(PASS), false);
    assert.equal(String(error.stack).includes(PASS), false);
    return true;
  });
  assert.equal(server.socket.destroyed, true);
});

test("IMAP timeout destroys the socket", async () => {
  const server = fakeServer([], { hang: true });
  const client = createReadOnlyImapClient({ user: "reader@example.com", password: PASS, timeoutMs: 30 }, { socketFactory: server.socketFactory });
  await assert.rejects(client.connect(), /逾時/);
  assert.equal(server.socket.destroyed, true);
});

test("CLI arguments and provider settings are parsed", () => {
  assert.deepEqual(parseCliArgs([]), {
    dryRun: false,
    maxMessages: 20,
    reportFile: "./shield-report.json",
    stateFile: "./shield-scan-state.json",
    unseenOnly: true,
    trustedSenders: [],
    blockedSenders: [],
  });
  const args = parseCliArgs([
    "--dry-run", "--max-messages", "500", "--all",
    "--report-file", "r.json", "--state-file=s.json",
    "--trusted-senders", "a@example.com,b@example.com",
    "--blocked-senders", "c@example.com",
    "--provider", "outlook",
  ]);
  assert.equal(args.maxMessages, 100);
  assert.equal(args.unseenOnly, false);
  assert.equal(args.dryRun, true);
  assert.equal(args.stateFile, "s.json");
  assert.deepEqual(args.trustedSenders, ["a@example.com", "b@example.com"]);
  assert.equal(parseCliArgs(["--max-messages", "0"]).maxMessages, 1);
  assert.throws(() => parseCliArgs(["--max-messages", "abc"]));
  assert.throws(() => parseCliArgs(["--unknown"]));
  assert.equal(resolveImapConfig({ provider: "hotmail" }).host, "outlook.office365.com");
  assert.deepEqual(
    resolveImapConfig({ provider: "custom" }, { DARKSTAR_IMAP_HOST: "mail.example.com", DARKSTAR_IMAP_PORT: "1993" }),
    { provider: "custom", host: "mail.example.com", port: 1993 },
  );
});

test("end-to-end scan writes a report and deduplicates the next run", async () => {
  const dir = tempDir();
  try {
    const reportFile = path.join(dir, "shield-report.json");
    const stateFile = path.join(dir, "shield-scan-state.json");
    let calls = 0;
    const fetchImpl = async () => {
      calls += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { content: JSON.stringify({
            threat_type: "none", confidence: 70, risk_delta: -5, summary: "分析完成", reasons: [],
          }) } }],
        }),
      };
    };
    const messages = fixtures().map((m) => parseRawRfc822ForShield(m.raw, { uid: m.uid }));
    let closed = 0;
    const imapClientFactory = () => ({
      async connect() {},
      async fetchMessages() { return messages; },
      async logout() { closed += 1; },
    });
    const out = capture();
    const options = {
      env: env({ GROQ_API_KEY: KEY }),
      reportFile, stateFile, imapClientFactory, fetchImpl, logger: out.logger,
    };
    const first = await runShieldScan(options);
    const saved = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    assert.deepEqual(saved, first);
    assert.equal(saved.read_only_imap, true);
    assert.equal(saved.paid_fallback, false);
    assert.equal(saved.summary.counts.scam, 1);
    assert.equal(saved.summary.counts.phishing, 1);
    assert.equal(saved.summary.counts.virus, 1);
    assert.equal(saved.summary.counts.official_verified, 1);
    assert.equal(calls, 3);
    assert.equal(JSON.parse(fs.readFileSync(stateFile, "utf8")).processed_keys.length, 4);

    const second = await runShieldScan(options);
    assert.equal(second.summary.skipped_duplicate_count, 4);
    assert.equal(second.summary.scanned_count, 0);
    assert.equal(second.summary.semantic_calls_made, 0);
    assert.equal(calls, 3);
    assert.equal(closed, 2);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["shield-report.json", "shield-scan-state.json"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("dry run neither creates nor modifies report or state files", async () => {
  const dir = tempDir();
  try {
    const reportFile = path.join(dir, "shield-report.json");
    const stateFile = path.join(dir, "shield-scan-state.json");
    const run = () => runShieldScan({
      dryRun: true, env: env(), reportFile, stateFile,
      imapClientFactory: factoryFor(fakeServer(fixtures())),
      logger: null,
    });
    const report = await run();
    assert.equal(report.summary.scanned_count, 4);
    assert.deepEqual(fs.readdirSync(dir), []);

    fs.writeFileSync(reportFile, "existing report");
    fs.writeFileSync(stateFile, '{"processed_keys":[]}');
    await run();
    assert.equal(fs.readFileSync(reportFile, "utf8"), "existing report");
    assert.equal(fs.readFileSync(stateFile, "utf8"), '{"processed_keys":[]}');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("missing AI keys and HTTP 429 return honest rule-only fallbacks", async () => {
  const dir = tempDir();
  try {
    const base = {
      dryRun: true,
      reportFile: path.join(dir, "r.json"),
      stateFile: path.join(dir, "s.json"),
      logger: null,
    };
    const message = [{ uid: 1, raw: rawMail() }];
    let calls = 0;
    const none = await runShieldScan({
      ...base,
      env: env(),
      imapClientFactory: factoryFor(fakeServer(message)),
      fetchImpl: async () => { calls += 1; throw new Error("unexpected call"); },
    });
    assert.equal(calls, 0);
    assert.equal(none.items[0].semantic_mode, "rule_only_fallback");
    assert.equal(none.items[0].semantic_reason, "missing_api_key");
    assert.equal(none.paid_fallback, false);

    for (const ai of [{ GROQ_API_KEY: KEY }, { GEMINI_API_KEY: "gemini-test-placeholder" }]) {
      const urls = [];
      const report = await runShieldScan({
        ...base,
        env: env(ai),
        imapClientFactory: factoryFor(fakeServer(message)),
        fetchImpl: async (url) => {
          urls.push(String(url));
          return { ok: false, status: 429, json: async () => ({}) };
        },
      });
      assert.equal(urls.length, 1);
      assert.equal(new URL(urls[0]).hostname, ai.GROQ_API_KEY ? "api.groq.com" : "generativelanguage.googleapis.com");
      assert.equal(report.items[0].semantic_mode, "rule_only_fallback");
      assert.equal(report.items[0].semantic_reason, "quota_exhausted_429");
      assert.equal(report.summary.semantic_fallback_count, 1);
      assert.equal(report.paid_fallback, false);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("files and CLI output contain no credentials or full email bodies", async () => {
  const dir = tempDir();
  try {
    const reportFile = path.join(dir, "shield-report.json");
    const stateFile = path.join(dir, "shield-scan-state.json");
    const body = PRIVATE_BODY + " " + "私人郵件內容。".repeat(30);
    const server = fakeServer([{
      uid: 1,
      raw: rawMail({ subject: "通知 " + PASS + " " + KEY, body }),
    }]);
    const out = capture();
    const code = await main(
      ["--all", "--report-file", reportFile, "--state-file", stateFile],
      {
        env: env({ GROQ_API_KEY: KEY, GEMINI_API_KEY: "gemini-secondary-canary" }),
        stdout: out.stream,
        stderr: out.stream,
        options: {
          imapClientFactory: factoryFor(server),
          fetchImpl: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
              choices: [{ message: { content: JSON.stringify({
                threat_type: "none", confidence: 50, risk_delta: 0,
                summary: "摘要 " + KEY,
                reasons: ["原因 " + PASS],
              }) } }],
            }),
          }),
        },
      },
    );
    assert.equal(code, 0);
    const combined = [
      fs.readFileSync(reportFile, "utf8"),
      fs.readFileSync(stateFile, "utf8"),
      ...out.lines,
    ].join("\n");
    for (const secret of [PASS, KEY, PRIVATE_BODY, "gemini-secondary-canary", "私人郵件內容。"]) {
      assert.equal(combined.includes(secret), false, secret);
    }
    assert.equal(server.commands.some((line) => line.endsWith("UID SEARCH ALL")), true);

    const failed = capture();
    const failedCode = await main(["--dry-run"], {
      env: env(),
      stdout: failed.stream,
      stderr: failed.stream,
      options: { imapClientFactory: factoryFor(fakeServer([], { authFail: true })) },
    });
    assert.equal(failedCode, 1);
    assert.equal(failed.lines.join("\n").includes(PASS), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("app password whitespace is removed and personal sender lists are applied", async () => {
  let received;
  const spaced = "abcd efgh ijkl mnop";
  const report = await runShieldScan({
    dryRun: true,
    env: { DARKSTAR_MAIL_USER: "reader@example.com", DARKSTAR_MAIL_PASS: spaced },
    stateFile: path.join(os.tmpdir(), "shield-nonexistent-state-" + process.pid + ".json"),
    blockedSenders: ["ming@example.com"],
    logger: null,
    imapClientFactory: (config) => {
      received = config.password;
      return {
        async fetchMessages() { return [parseRawRfc822ForShield(rawMail(), { uid: 1 })]; },
        async logout() {},
      };
    },
  });
  assert.equal(received, "abcdefghijklmnop");
  assert.equal(report.items[0].intercepted, true);
  assert.equal(JSON.stringify(report).includes("abcdefghijklmnop"), false);
});
