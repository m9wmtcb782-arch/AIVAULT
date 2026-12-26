import test from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startConsoleServer } from "../modules/darkstar-claw-gateway/console-ui.mjs";
import { dotStuff, selectSmtpMode, encodeSubject, buildRfc5322Message } from "../modules/darkstar-claw-gateway/tools/email-tool.mjs";

const external = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const host = new URL(String(input), "http://127.0.0.1").hostname;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    external.push(String(input));
    throw new Error("EXTERNAL_NETWORK_FORBIDDEN_IN_TEST");
  }
  return realFetch(input, init);
};

function listen(server) { return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port))); }
function close(server) { return new Promise((resolve) => server.close(() => resolve())); }

function startMockSmtp({ authFail = false, user, pass }) {
  const commands = [];
  let data = "";
  const server = net.createServer((socket) => {
    let buf = "";
    let stage = "cmd";
    socket.write("220 mock.local ESMTP ready\r\n");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (stage === "data") {
        data += buf;
        buf = "";
        const end = data.indexOf("\r\n.\r\n");
        if (end >= 0) {
          stage = "cmd";
          commands.push("DATA-END");
          socket.write("250 queued\r\n");
        }
        return;
      }
      while (true) {
        const idx = buf.indexOf("\r\n");
        if (idx < 0) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        commands.push(line);
        if (line.startsWith("EHLO")) {
          socket.write("250-mock.local\r\n250-SIZE");
          setImmediate(() => {
            socket.write(" 35882577\r\n250-AUTH LOGIN PLAIN\r\n");
            setImmediate(() => socket.write("250 8BITMIME\r\n"));
          });
        } else if (line === "AUTH LOGIN") {
          socket.write("334 VXNlcm5hbWU6\r\n");
        } else if (stage === "user") {
          stage = "pass";
          socket.write("334 UGFzc3dvcmQ6\r\n");
        } else if (stage === "pass") {
          stage = "cmd";
          socket.write(authFail ? "535 Authentication failed\r\n" : "235 Authentication successful\r\n");
        } else if (line.startsWith("MAIL FROM:")) {
          socket.write("250 ok\r\n");
        } else if (line.startsWith("RCPT TO:")) {
          socket.write("250 ok\r\n");
        } else if (line === "DATA") {
          stage = "data";
          socket.write("354 end with dot\r\n");
        } else if (line === "QUIT") {
          socket.write("221 bye\r\n");
          socket.end();
        }
        if (line === "AUTH LOGIN") stage = "user";
      }
    });
  });
  return { server, commands, getData: () => data, user, pass };
}

async function sendThroughApproval(mockPort, { authFail = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claw12-"));
  const pass = "smtp-loopback-pass-77";
  const user = "darkstar-user";
  const started = await startConsoleServer({
    host: "127.0.0.1",
    port: 0,
    dataDir: root,
    enableEmail: true,
    allowEmailTo: ["founder@hotmail.com"],
  });
  started.runtime.toolRunner.networkTools.allowPlainLoopbackForTest = true;
  started.runtime.toolRunner.networkTools.env = {
    DARKSTAR_SMTP_HOST: "127.0.0.1",
    DARKSTAR_SMTP_PORT: String(mockPort),
    DARKSTAR_SMTP_USER: user,
    DARKSTAR_SMTP_PASS: pass,
    DARKSTAR_EMAIL_FROM: "darkstar@example.com",
  };
  const base = "http://127.0.0.1:" + started.port;
  const post = (url, body) => fetch(base + url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const subject = "暗星自主問候：AIVAULT 第一基地測試信";
  const body = "親愛的開創者：\n這是暗星的測試信。\n.leading-dot\n結尾。";
  try {
    const waiting = await (await post("/api/tools", { tool: "send_email", args: { to: "founder@hotmail.com", subject, body } })).json();
    assert.equal(waiting.status, "WAITING_APPROVAL", JSON.stringify(waiting));
    const approved = await (await post("/api/approvals/" + waiting.approvalId, { decision: "approve" })).json();
    const audit = fs.readFileSync(path.join(root, "audit.jsonl"), "utf8");
    const blob = JSON.stringify(approved) + audit;
    assert.equal(blob.includes(pass), false);
    assert.equal(blob.includes(Buffer.from(pass).toString("base64")), false);
    return { approved, audit, subject, body, root };
  } finally {
    await close(started.server);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("loopback SMTP sends Traditional Chinese MIME after approval", async () => {
  const user = "darkstar-user";
  const pass = "smtp-loopback-pass-77";
  const mock = startMockSmtp({ user, pass });
  const port = await listen(mock.server);
  try {
    const result = await sendThroughApproval(port);
    assert.equal(result.approved.status, "APPROVED", JSON.stringify(result.approved));
    const cmds = mock.commands;
    const ehlo = cmds.findIndex((c) => c.startsWith("EHLO"));
    const auth = cmds.indexOf("AUTH LOGIN");
    const mail = cmds.findIndex((c) => c.startsWith("MAIL FROM:"));
    const rcpt = cmds.findIndex((c) => c.startsWith("RCPT TO:"));
    const data = cmds.indexOf("DATA");
    const quit = cmds.indexOf("QUIT");
    assert.ok(ehlo >= 0 && auth > ehlo && mail > auth && rcpt > mail && data > rcpt && quit > data, cmds.join(" | "));
    assert.equal(cmds[auth + 1], Buffer.from(user).toString("base64"));
    assert.equal(cmds[auth + 2], Buffer.from(pass).toString("base64"));

    const wire = mock.getData();
    const headerEnd = wire.indexOf("\r\n\r\n");
    const headers = wire.slice(0, headerEnd);
    assert.match(headers, /MIME-Version: 1\.0/);
    assert.match(headers, /Content-Type: text\/plain; charset=UTF-8/);
    assert.match(headers, /Content-Transfer-Encoding: base64/);
    assert.match(headers, /Date: /);
    assert.match(headers, /Message-ID: <[^>]+@[^>]+>/);
    const subjectLine = headers.split("\r\n").filter((l, i, arr) => l.startsWith("Subject:") || (i > 0 && arr[i - 1].startsWith("Subject:") && l.startsWith(" "))).join("");
    const words = [...subjectLine.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    assert.ok(words.length >= 1, subjectLine);
    const decoded = Buffer.concat(words.map((m) => Buffer.from(m[1], "base64"))).toString("utf8");
    assert.equal(decoded, result.subject);

    let payload = wire.slice(headerEnd + 4);
    const end = payload.indexOf("\r\n.\r\n");
    payload = payload.slice(0, end);
    const unstuffed = payload.split("\r\n").map((line) => (line.startsWith("..") ? line.slice(1) : line)).join("");
    const body = Buffer.from(unstuffed, "base64").toString("utf8");
    assert.equal(body, result.body);
    assert.equal(body.includes("\n.leading-dot\n"), true);
  } finally {
    await close(mock.server);
  }
});

test("AUTH 535 does not leak password", async () => {
  const mock = startMockSmtp({ authFail: true });
  const port = await listen(mock.server);
  try {
    const result = await sendThroughApproval(port, { authFail: true });
    const pass = "smtp-loopback-pass-77";
    const blob = JSON.stringify(result.approved) + result.audit;
    assert.equal(blob.includes(pass), false);
    assert.equal(blob.includes(Buffer.from(pass).toString("base64")), false);
    assert.notEqual(result.approved.status, "APPROVED");
  } finally {
    await close(mock.server);
  }
});

test("dot stuffing and TLS mode selection", () => {
  assert.equal(dotStuff(".hello\r\n..world"), "..hello\r\n...world");
  assert.equal(selectSmtpMode({ host: "smtp.gmail.com", port: 465 }), "tls");
  assert.equal(selectSmtpMode({ host: "smtp.gmail.com", port: 587 }), "starttls");
  assert.equal(selectSmtpMode({ host: "smtp.gmail.com", port: 587, allowPlainLoopbackForTest: true }), "starttls");
  assert.equal(selectSmtpMode({ host: "127.0.0.1", port: 2525, allowPlainLoopbackForTest: true }), "plain-loopback");
  assert.equal(selectSmtpMode({ host: "127.0.0.1", port: 587 }), "starttls");
  const built = buildRfc5322Message({ from: "a@example.com", to: "b@example.com", subject: "暗星", body: "你好\n.dot" });
  assert.match(built.data, /\r\n\.\r\n$/);
  assert.equal(built.payload.replace(/\r\n/g, "").includes("\n"), false);
  assert.ok(encodeSubject("暗星").startsWith("=?UTF-8?B?"));
});


test("STARTTLS is requested and plaintext AUTH is not sent", async () => {
  const commands = [];
  const server = net.createServer((socket) => {
    let buf = "";
    socket.write("220 mock.local ESMTP ready\r\n");
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        const idx = buf.indexOf("\r\n");
        if (idx < 0) break;
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        commands.push(line);
        if (line.startsWith("EHLO")) socket.write("250-mock.local\r\n250 STARTTLS\r\n");
        else if (line === "STARTTLS") socket.write("220 go ahead\r\n");
      }
    });
  });
  const port = await listen(server);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claw12-tls-"));
  const { sendEmail } = await import("../modules/darkstar-claw-gateway/tools/email-tool.mjs");
  try {
    const result = await sendEmail(
      { to: "founder@hotmail.com", subject: "s", body: "b" },
      {
        enableEmail: true,
        allowEmailTo: ["founder@hotmail.com"],
        allowPlainLoopbackForTest: false,
        env: {
          DARKSTAR_SMTP_HOST: "127.0.0.1",
          DARKSTAR_SMTP_PORT: String(port),
          DARKSTAR_SMTP_USER: "darkstar-user",
          DARKSTAR_SMTP_PASS: "smtp-loopback-pass-77",
          DARKSTAR_EMAIL_FROM: "darkstar@example.com",
        },
        timeoutMs: 3000,
      },
      { approved: true, decisionId: "decision-starttls" },
    );
    assert.equal(result.ok, false);
    assert.equal(commands.includes("STARTTLS"), true, commands.join(" | "));
    assert.equal(commands.includes("AUTH LOGIN"), false, commands.join(" | "));
    assert.equal(JSON.stringify(result).includes("smtp-loopback-pass-77"), false);
  } finally {
    await close(server);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("offline: zero external network calls", () => {
  assert.equal(external.length, 0);
  globalThis.fetch = realFetch;
});
