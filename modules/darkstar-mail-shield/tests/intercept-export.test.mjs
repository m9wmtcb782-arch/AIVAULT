import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  filterInterceptedEmails,
  extractSuspiciousUrlDomains,
  sanitizeCsvCell,
  buildInterceptedCsv,
} from "../intercept-export.mjs";
import { sanitizeDigestLine } from "../weekly-digest.mjs";

function mail(id, threat, extra = {}) {
  return {
    id,
    from: "victim.real@gmail.com",
    subject: "測試 " + id,
    received_at: "2026-12-26T12:48:00Z",
    category: threat === "none" ? "general" : "scam",
    threat_type: threat,
    risk_score: threat === "none" ? 0 : 85,
    intercepted: threat !== "none",
    reasons: ["可疑內容"],
    ...extra,
  };
}

function parseCsv(csv) {
  const text = csv.charCodeAt(0) === 0xfeff ? csv.slice(1) : csv;
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const ids = (list) => list.map((item) => item.id);

test("filters threat types and excludes safe and user-trusted mail", () => {
  const list = [
    mail("s1", "scam"),
    mail("s2", "scam"),
    mail("p1", "phishing"),
    mail("v1", "virus"),
    mail("safe", "none"),
    mail("trusted", "scam", { intercepted: false, user_trusted: true }),
    mail("trusted2", "phishing", { user_trusted: true }),
    mail("released", "scam", { intercepted: false }),
    mail("trash", "virus", { trashed: true }),
  ];
  assert.deepEqual(ids(filterInterceptedEmails(list)), ["s1", "s2", "p1", "v1"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { threatType: "all" })), ["s1", "s2", "p1", "v1"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { threatType: "scam" })), ["s1", "s2"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { threatType: "phishing" })), ["p1"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { threatType: "virus" })), ["v1"]);
  assert.deepEqual(filterInterceptedEmails(list, { threatType: "unknown" }), []);
  assert.deepEqual(filterInterceptedEmails(null), []);

  const implicit = [
    { id: "a", intercepted: true },
    { id: "b", category: "scam" },
    { id: "c", threat_type: "virus" },
    { id: "d", category: "general" },
    { id: "hard", threat_type: "virus", intercepted: true, hard_intercepted: true, user_trusted: true },
  ];
  assert.deepEqual(ids(filterInterceptedEmails(implicit)), ["a", "b", "c", "hard"]);

  const wrapped = {
    id: "wrapped",
    subject: "匯入信件",
    raw: { from: "x@example.com", date: "2026-12-26T00:00:00Z" },
    classification: { intercepted: true, threat_type: "phishing", risk_score: 70, reasons: [] },
  };
  assert.deepEqual(ids(filterInterceptedEmails([wrapped], { threatType: "phishing" })), ["wrapped"]);
  const csv = buildInterceptedCsv(list, { threatType: "phishing" });
  assert.deepEqual(parseCsv(csv).slice(1).map((row) => row[4]), ["測試 p1"]);
});

test("filters inclusive date ranges using Asia/Taipei calendar days", () => {
  const list = [
    mail("before", "scam", { received_at: "2026-12-25T15:59:59Z" }),
    mail("start", "scam", { received_at: "2026-12-25T16:00:00Z" }),
    mail("end", "phishing", { received_at: "2026-12-26T15:59:59Z" }),
    mail("after", "virus", { received_at: "2026-12-26T16:00:00Z" }),
    mail("missing", "scam", { received_at: "" }),
  ];
  assert.deepEqual(ids(filterInterceptedEmails(list, { fromDate: "2026-12-26", toDate: "2026-12-26" })), ["start", "end"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { fromDate: "2026-12-26" })), ["start", "end", "after"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { toDate: "2026-12-26" })), ["before", "start", "end"]);
  assert.deepEqual(ids(filterInterceptedEmails(list, { fromDate: "2026-12-26", toDate: "2026-12-27", threatType: "virus" })), ["after"]);
  assert.deepEqual(filterInterceptedEmails(list, { fromDate: "2026-02-30" }), []);
  assert.equal(filterInterceptedEmails(list).length, 5);
  const rows = parseCsv(buildInterceptedCsv(list, { fromDate: "2026-12-26", toDate: "2026-12-26" }));
  assert.deepEqual(rows.slice(1).map((row) => row[0]), ["2026/12/26 00:00", "2026/12/26 23:59"]);
});

test("CSV starts with UTF-8 BOM and has seven Traditional Chinese columns", () => {
  const csv = buildInterceptedCsv([
    mail("s", "scam"),
    mail("p", "phishing", { body: "https://fake-bank.example.com/login?token=secret123" }),
    mail("v", "virus", { received_at: null, from: "", from_domain: "sender.example.com" }),
  ]);
  assert.equal(csv[0], "\uFEFF");
  assert.deepEqual([...new TextEncoder().encode(csv).slice(0, 3)], [0xef, 0xbb, 0xbf]);
  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], ["收件時間 (台北)", "威脅類型", "風險分數", "寄件網域／脫敏寄件者", "主旨摘要", "可疑網址網域", "暗星攔截理由"]);
  assert.equal(csv.slice(1).split("\r\n")[0], "收件時間 (台北),威脅類型,風險分數,寄件網域／脫敏寄件者,主旨摘要,可疑網址網域,暗星攔截理由");
  for (const row of rows) assert.equal(row.length, 7);
  assert.deepEqual(rows[1], ["2026/12/26 20:48", "詐騙", "85", "v***@gmail.com", "測試 s", "無", "可疑內容"]);
  assert.equal(rows[2][1], "釣魚");
  assert.equal(rows[2][5], "fake-bank.example.com");
  assert.equal(rows[3][0], "時間未提供");
  assert.equal(rows[3][1], "病毒");
  assert.equal(rows[3][3], "sender.example.com");
  assert.equal(parseCsv(buildInterceptedCsv([])).length, 1);
});

test("neutralizes spreadsheet formulas and escapes CSV fields", () => {
  const formulas = ["=CMD|' /C calc'!A0", "+1+1", "-2+3", "@SUM(1+1)", "\t=1+1", "\r=1+1", "   =1+1", "\n+1", "\tplain", "\rplain"];
  for (const formula of formulas) {
    const cell = sanitizeCsvCell(formula);
    const parsed = parseCsv(cell)[0][0];
    assert.equal(parsed[0], "'", JSON.stringify(formula));
    const row = parseCsv(buildInterceptedCsv([mail("f", "scam", { subject: formula })]))[1];
    assert.equal(row[4][0], "'", JSON.stringify(formula));
  }
  assert.equal(sanitizeCsvCell("+1+1"), "'+1+1");
  assert.equal(sanitizeCsvCell("一般,主旨"), '"一般,主旨"');
  assert.equal(sanitizeCsvCell('他說 "你好"'), '"他說 ""你好"""');
  assert.equal(sanitizeCsvCell("=1,2"), '"\'=1,2"');
  assert.equal(sanitizeCsvCell(85), "85");
  assert.equal(sanitizeCsvCell(null), "");
  assert.equal(sanitizeCsvCell("正常主旨"), "正常主旨");
});

test("extracts unique URL domains and removes paths, credentials, and queries", () => {
  const email = {
    urls: ["https://fake-bank.example.com/login?token=secret123"],
    links: [{ href: "https://user:pass@links.example.net/path#session" }, "https://FAKE-BANK.example.com/other"],
    body: "請點擊 https://body.example.org/a/b?session=abc，或 www.www-example.com/x。",
    snippet: "hxxp://defanged.example.com/reset",
    reasons: ["可疑網址 http://reason.example.com:8080/pay?id=1"],
  };
  const domains = extractSuspiciousUrlDomains(email);
  assert.deepEqual(domains, [
    "fake-bank.example.com",
    "links.example.net",
    "body.example.org",
    "www.www-example.com",
    "defanged.example.com",
    "reason.example.com",
  ]);
  assert.equal(JSON.stringify(domains).includes("secret123"), false);
  assert.deepEqual(extractSuspiciousUrlDomains({ body: "聯絡 victim.real@gmail.com" }), []);
  assert.deepEqual(extractSuspiciousUrlDomains(null), []);
  const csv = buildInterceptedCsv([mail("u", "phishing", {
    ...email,
    subject: "請看 https://fake-bank.example.com/private/path?token=secret123",
  })]);
  assert.equal(parseCsv(csv)[1][5], domains.join("; "));
  for (const leaked of ["secret123", "/private/path", "user:pass", "session=abc"]) {
    assert.equal(csv.includes(leaked), false, leaked);
  }
});

test("scrubs personal email addresses and secrets", () => {
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature";
  const secrets = ["hunter2secret", "gsk_1234567890abcdef", "AIzaSyTest1234567890", "ghp_1234567890abcdefghij", jwt, "sk-1234567890abcdefghij", "tokenvalue123", "apivalue123"];
  const injected = [
    "victim.real@gmail.com",
    "password=hunter2secret",
    "gsk_1234567890abcdef",
    "AIzaSyTest1234567890",
    "ghp_1234567890abcdefghij",
    "Bearer " + jwt,
    "sk-1234567890abcdefghij",
    "token=tokenvalue123",
    "api_key=apivalue123",
    jwt,
  ].join(" ");
  const cell = sanitizeCsvCell(injected);
  assert.equal(cell, sanitizeDigestLine(injected));
  const csv = buildInterceptedCsv([mail("private", "scam", { subject: injected, reasons: [injected] })]);
  for (const output of [cell, csv]) {
    assert.equal(output.includes("victim.real"), false);
    assert.equal(output.includes("v***@gmail.com"), true);
    for (const secret of secrets) assert.equal(output.includes(secret), false, secret);
  }
  const sender = parseCsv(buildInterceptedCsv([mail("sender", "scam", { from: "某人 <other.person@example.com>" })]))[1][3];
  assert.equal(sender, "o***@example.com");
});

test("export module is browser-compatible and UI avoids unsafe HTML", () => {
  const source = fs.readFileSync(new URL("../intercept-export.mjs", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^\s*import\s.*?from\s+["']([^"']+)["']/gm)].map((match) => match[1]);
  assert.deepEqual(imports, ["./weekly-digest.mjs"]);
  for (const file of ["../intercept-export.mjs", "../mail-shield-ui.js", "../mail-shield-page.html"]) {
    const text = fs.readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(/\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\beval\s*\(/.test(text), false, file);
  }
});
