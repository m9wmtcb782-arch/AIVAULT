import test from "node:test";
import assert from "node:assert/strict";
import { buildMailtoUrl, buildEmlFile, encodeBase64 } from "../draft-handoff.mjs";
import { createVoiceComposeSession, processComposeTurn, finalizeComposeSession, unlockComposeSession } from "../voice-compose-controller.mjs";

function draft(overrides = {}) {
  return {
    state: "confirmed_ready_to_send",
    locked: true,
    confirmation_token: "confirm_local_test",
    finalized_at: "2026-12-26T13:16:00.000Z",
    recipient: { name: "王小明", email: "ming@example.com" },
    subject: "下週合作提案 & 會議？",
    body: "王小明 您好：\n\n感謝您的時間與協助。我們下週三討論合作提案 😀。\n敬祝 順心",
    attachments: [],
    ...overrides,
  };
}

function splitMessage(text) {
  const i = text.indexOf("\r\n\r\n");
  assert.ok(i >= 0);
  return { headers: text.slice(0, i), body: text.slice(i + 4) };
}
function decodeWords(text) {
  return [...text.matchAll(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g)]
    .map((m) => Buffer.from(m[1], "base64").toString("utf8")).join("");
}
function headerValue(headers, name) {
  const unfolded = headers.replace(/\r\n[ \t]/g, " ");
  const line = unfolded.split("\r\n").find((l) => l.startsWith(name + ":"));
  return line ? line.slice(name.length + 1).trim() : null;
}
function assertCrlf(eml) {
  assert.equal(/(^|[^\r])\n/.test(eml), false);
  for (const line of eml.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 998);
}
function parseMultipart(eml) {
  const top = splitMessage(eml);
  const type = headerValue(top.headers, "Content-Type");
  const match = /^multipart\/mixed; boundary="(----=_DarkStarMailShield_[^"]+)"$/.exec(type);
  assert.ok(match, type);
  const boundary = match[1];
  assert.ok(boundary.length <= 70);
  const chunks = top.body.split("--" + boundary);
  assert.equal(chunks[0], "");
  assert.equal(chunks[chunks.length - 1], "--\r\n");
  return chunks.slice(1, -1).map((chunk) => {
    assert.ok(chunk.startsWith("\r\n"));
    assert.ok(chunk.endsWith("\r\n"));
    return splitMessage(chunk.slice(2, -2));
  });
}

test("both handoff builders reject drafts that are not explicitly finalized", () => {
  const invalid = [
    null, {},
    draft({ state: "drafting" }),
    draft({ locked: false }),
    draft({ locked: "true" }),
    draft({ confirmation_token: "" }),
    draft({ confirmation_token: null }),
    draft({ recipient: { name: "王小明", email: "invalid" } }),
  ];
  for (const d of invalid) {
    for (const result of [buildMailtoUrl(d), buildEmlFile(d)]) {
      assert.equal(result.ok, false);
      assert.equal(result.code, "DRAFT_NOT_CONFIRMED");
    }
  }
});

test("works with finalized voice sessions and rejects them after unlocking", () => {
  const settings = { allow_compose_send: true, paid_fallback: false };
  let s = createVoiceComposeSession({
    userId: "alice",
    contacts: [{ name: "王小明", role_company: "台積電", email: "ming@example.com" }],
    userSettings: settings,
  });
  s = processComposeTurn(s, "寫信給王小明討論下週合作提案");
  assert.equal(buildEmlFile(s).code, "DRAFT_NOT_CONFIRMED");
  s = finalizeComposeSession(s, { userSettings: settings });
  assert.equal(s.state, "confirmed_ready_to_send");
  assert.equal(buildMailtoUrl(s).ok, true);
  assert.equal(buildEmlFile(s).ok, true);
  s = unlockComposeSession(s);
  assert.equal(buildMailtoUrl(s).code, "DRAFT_NOT_CONFIRMED");
  assert.equal(buildEmlFile(s).code, "DRAFT_NOT_CONFIRMED");
});

test("mailto encodes Chinese content and warns about truncation and attachments", () => {
  const d = draft();
  const result = buildMailtoUrl(d);
  assert.equal(result.ok, true);
  assert.equal(result.url, "mailto:ming@example.com?subject=" + encodeURIComponent(d.subject) + "&body=" + encodeURIComponent(d.body));
  assert.equal(result.truncated, false);
  assert.equal(result.has_attachments, false);
  assert.deepEqual(result.warnings, []);
  assert.equal(result.paid_fallback, false);

  const long = draft({
    body: "這是一段很長的繁體中文內容😀。".repeat(100),
    attachments: [{ name: "照片.png", mime: "image/png", size: 3 }],
  });
  const cut = buildMailtoUrl(long);
  assert.equal(cut.ok, true);
  assert.ok(cut.url.length <= 1900);
  assert.equal(cut.truncated, true);
  assert.equal(cut.has_attachments, true);
  assert.ok(cut.warnings.includes("mailto: 不支援自動帶附件，請於郵件 App 補附或改下載 .eml"));
  assert.ok(cut.warnings.some((w) => w.includes("截斷") && w.includes(".eml")));
  const decoded = decodeURIComponent(cut.url.split("&body=")[1]);
  assert.ok(decoded.length > 0 && long.body.startsWith(decoded));
  assert.equal(decoded.includes("\uFFFD"), false);
  assert.ok(buildMailtoUrl(long, { maxUrlLength: 500 }).url.length <= 500);
  assert.equal(buildMailtoUrl(d, { maxUrlLength: 10 }).ok, false);

  const special = buildMailtoUrl(draft({ recipient: { email: "a?bcc=x&y@example.com" } }));
  if (special.ok) {
    assert.equal(special.url.split("?").length, 2);
    assert.equal(new URL(special.url).searchParams.has("bcc"), false);
  }
});

test("base64 encoding matches standard encoding", () => {
  for (let n = 0; n < 20; n += 1) {
    const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37) % 256);
    assert.equal(encodeBase64(bytes), Buffer.from(bytes).toString("base64"));
  }
});

test("builds a text-only UTF-8 EML that decodes to the original content", () => {
  const d = draft({ from: { name: "暗星", email: "sender@example.com" } });
  d.subject = d.subject.repeat(5);
  const result = buildEmlFile(d);
  assert.equal(result.ok, true);
  assert.equal(result.mime, "message/rfc822");
  assert.equal(result.attachment_count, 0);
  assert.equal(result.paid_fallback, false);
  assert.ok(result.filename.endsWith(".eml"));
  assert.equal(result.byte_size, Buffer.byteLength(result.eml));
  assertCrlf(result.eml);
  const { headers, body } = splitMessage(result.eml);
  assert.equal(headerValue(headers, "Date"), "Sat, 26 Dec 2026 13:16:00 +0000");
  assert.equal(headerValue(headers, "MIME-Version"), "1.0");
  assert.equal(decodeWords(headerValue(headers, "Subject")), d.subject);
  assert.equal(decodeWords(headerValue(headers, "To")), "王小明");
  assert.ok(headerValue(headers, "To").endsWith("<ming@example.com>"));
  assert.ok(headerValue(headers, "From").endsWith("<sender@example.com>"));
  assert.equal(headerValue(headers, "Content-Type"), 'text/plain; charset="UTF-8"');
  assert.equal(headerValue(headers, "Content-Transfer-Encoding"), "base64");
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8"), d.body);
  for (const line of body.trimEnd().split("\r\n")) assert.ok(line.length <= 76);
  for (const word of headers.match(/=\?UTF-8\?B\?[^?]+\?=/g)) assert.ok(word.length <= 75);
  assert.equal(result.eml.includes(d.confirmation_token), false);
});

test("builds multipart EML with exact image and PDF bytes", () => {
  const image = Uint8Array.from({ length: 300 }, (_, i) => i % 256);
  const pdf = new TextEncoder().encode("%PDF-1.4\n測試文件\n%%EOF");
  const attachments = [
    { name: "會議照片.png", mime: "image/png", bytes: image },
    { name: "report.pdf", mime: "application/pdf", bytes: pdf },
  ];
  const d = draft({ attachments: attachments.map(({ name, mime, bytes }) => ({ name, mime, size: bytes.length })) });
  const result = buildEmlFile(d, attachments);
  assert.equal(result.ok, true);
  assert.equal(result.attachment_count, 2);
  assertCrlf(result.eml);
  const parts = parseMultipart(result.eml);
  assert.equal(parts.length, 3);
  assert.equal(headerValue(parts[0].headers, "Content-Type"), 'text/plain; charset="UTF-8"');
  assert.equal(Buffer.from(parts[0].body, "base64").toString("utf8"), d.body);
  for (let i = 0; i < attachments.length; i += 1) {
    const part = parts[i + 1];
    assert.equal(headerValue(part.headers, "Content-Type"), attachments[i].mime);
    assert.equal(headerValue(part.headers, "Content-Transfer-Encoding"), "base64");
    const disposition = headerValue(part.headers, "Content-Disposition");
    assert.ok(disposition.startsWith('attachment; filename="'));
    const encoded = /filename\*=UTF-8''([^\s;]+)/.exec(disposition);
    assert.ok(encoded);
    assert.equal(decodeURIComponent(encoded[1]), attachments[i].name);
    assert.deepEqual(new Uint8Array(Buffer.from(part.body, "base64")), attachments[i].bytes);
    for (const line of part.body.split("\r\n")) assert.ok(line.length <= 76);
  }
  assert.equal(buildEmlFile(d, []).code, "ATTACHMENT_MISSING");
});

test("rejects oversized and dangerous attachments", () => {
  const half = new Uint8Array(13 * 1024 * 1024);
  const tooLarge = buildEmlFile(draft(), [
    { name: "a.pdf", bytes: half },
    { name: "b.pdf", bytes: half },
  ]);
  assert.equal(tooLarge.ok, false);
  assert.equal(tooLarge.code, "ATTACHMENT_TOO_LARGE");

  for (const name of ["run.exe", "invoice.pdf.exe", "script.js", "disk.iso", "a.SCR", "a.bat", "a.vbs",
    "a.cmd", "a.msi", "a.ps1", "a.docm", "a.xlsm", "run.exe. "]) {
    const result = buildEmlFile(draft(), [{ name, bytes: new Uint8Array([1]) }]);
    assert.equal(result.ok, false, name);
    assert.equal(result.code, "DANGEROUS_ATTACHMENT", name);
  }
  const disguised = buildEmlFile(draft(), [{ name: "photo.png", mime: "application/x-msdownload", bytes: new Uint8Array([1]) }]);
  assert.equal(disguised.code, "DANGEROUS_ATTACHMENT");

  const safe = buildEmlFile(draft(), [{
    name: 'quote".pdf', mime: "text/html", bytes: new Uint8Array([1]),
  }]);
  assert.equal(safe.ok, true);
  assert.equal(safe.eml.includes("text/html"), false);
});

test("rejects CRLF injection in headers and attachment filenames", () => {
  for (const newline of ["\r\n", "\n", "\r"]) {
    const injected = newline + "Bcc: attacker@example.com";
    const cases = [
      draft({ subject: "主旨" + injected }),
      draft({ recipient: { name: "王小明", email: "ming@example.com" + injected } }),
      draft({ recipient: { name: "王小明" + injected, email: "ming@example.com" } }),
      draft({ from: "sender@example.com" + injected }),
      draft({ attachments: [{ name: "a.pdf" + injected, size: 1 }] }),
    ];
    for (const d of cases) {
      for (const result of [buildMailtoUrl(d), buildEmlFile(d)]) {
        assert.equal(result.ok, false);
        assert.equal(result.code, "HEADER_INJECTION");
      }
    }
    const attachment = buildEmlFile(draft(), [{ name: "a.pdf" + injected, bytes: new Uint8Array([1]) }]);
    assert.equal(attachment.ok, false);
    assert.equal(attachment.code, "HEADER_INJECTION");
  }
});
