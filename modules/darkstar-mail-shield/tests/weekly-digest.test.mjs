import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  sanitizeDigestLine,
  buildDarkstarWeeklyDigest,
  formatDarkstarWeeklyDigestText,
  formatTaipeiDateTime,
} from "../weekly-digest.mjs";
import { classifyEmail } from "../classifier-engine.mjs";
import { runImapShieldScan } from "../imap-shield-bridge.mjs";

const samples = [
  { from: "alice.secret@gmail.com", subject: "解除分期", body: "請立即匯款解除分期。" },
  { from: "bob.secret@gmail.com", subject: "另一封通知", body: "請立即匯款解除分期。" },
  { from: "security@login-check.example", subject: "驗證", body: "請登入 https://bit.ly/fake", spf: "fail" },
  { from: "invoice@billing.example", subject: "附件", body: "請查看", attachments: ["a.exe"] },
  { from: "einvoice@einvoice.nat.gov.tw", subject: "電子發票", body: "您的發票", spf: "pass", dkim: "pass", dmarc: "pass" },
  { from: "friend@example.com", subject: "朋友來信", body: "你好" },
];

function uiItems() {
  return samples.map((raw, index) => ({
    id: String(index),
    subject: raw.subject,
    raw: { ...raw, received_at: "2026-12-26T12:48:00Z" },
    classification: classifyEmail(raw, { trustedSenders: ["friend@example.com"] }),
  }));
}

test("weekly digest counts classified UI emails", () => {
  const digest = buildDarkstarWeeklyDigest(uiItems());
  assert.equal(digest.schema_version, "1.0");
  assert.equal(digest.paid_fallback, false);
  assert.equal(digest.source_label, "演練範例");
  assert.equal(digest.total_scanned, 6);
  assert.equal(digest.intercepted_total, 4);
  assert.deepEqual(digest.threat_counts, { scam: 2, phishing: 1, virus: 1 });
  assert.equal(digest.official_verified_count, 1);
  assert.equal(digest.user_trusted_count, 1);
  assert.equal(digest.text, formatDarkstarWeeklyDigestText(digest));
  assert.equal(digest.text.includes("2026/12/26 20:48"), true);
  assert.equal(digest.safety_recommendations.length, 3);
});

test("weekly digest reads raw scan reports and formats Taipei scan time", async () => {
  const report = await runImapShieldScan(samples.map((item, i) => ({ ...item, uid: i + 1 })), { semantic: { enabled: false } });
  report.generated_at = "2026-12-26T12:48:00Z";
  const digest = buildDarkstarWeeklyDigest(report);
  assert.equal(digest.source_label, "真實暗星掃描回報");
  assert.equal(digest.last_scan_at, "2026/12/26 20:48");
  assert.equal(digest.total_scanned, 6);
  assert.equal(digest.intercepted_total, 4);
  assert.deepEqual(digest.threat_counts, { scam: 2, phishing: 1, virus: 1 });
  assert.equal(digest.official_verified_count, 1);
});

test("top three high-risk reasons are aggregated and ordered deterministically", () => {
  const item = (reasons, intercepted = true) => ({
    category: intercepted ? "scam" : "general",
    threat_type: intercepted ? "scam" : "none",
    intercepted,
    reasons,
  });
  const input = [
    item(["原因乙", "原因甲", "原因甲", "共同原因"]),
    item(["共同原因", "原因丙"]),
    item(["原因乙", "原因丁"]),
    item(["共同原因"]),
    item(["安全原因", "安全原因二"], false),
  ];
  const expected = [
    { reason: "共同原因", count: 3 },
    { reason: "原因乙", count: 2 },
    { reason: "原因丙", count: 1 },
  ];
  const sortedTie = ["原因甲", "原因丙", "原因丁"].sort();
  expected[2] = { reason: sortedTie[0], count: 1 };
  assert.deepEqual(buildDarkstarWeeklyDigest(input).top_reasons, expected);
  assert.deepEqual(buildDarkstarWeeklyDigest([...input].reverse()).top_reasons, expected);
});

test("empty and clean inboxes produce a clean digest", () => {
  for (const input of [[], { generated_at: "2026-12-26T00:00:00Z", items: [] }, [
    { category: "general", threat_type: "none", intercepted: false, reasons: [] },
  ]]) {
    const digest = buildDarkstarWeeklyDigest(input);
    assert.equal(digest.intercepted_total, 0);
    assert.deepEqual(digest.threat_counts, { scam: 0, phishing: 0, virus: 0 });
    assert.deepEqual(digest.top_reasons, []);
    assert.equal(digest.safety_recommendations.length, 1);
    assert.match(digest.text, /無高風險原因/);
    assert.equal(digest.paid_fallback, false);
  }
});

test("digest scrubs personal email addresses and secrets", () => {
  const secrets = [
    "abc123",
    "gsk_1234567890abcdef",
    "AIzaSyTest1234567890",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature",
    "ghp_1234567890abcdefghij",
    "sk-1234567890abcdefghij",
    "tokenvalue123",
    "apivalue123",
  ];
  const injected = [
    "alice.secret@gmail.com",
    "password=abc123",
    "gsk_1234567890abcdef",
    "AIzaSyTest1234567890",
    "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature",
    "ghp_1234567890abcdefghij",
    "sk-1234567890abcdefghij",
    "token=tokenvalue123",
    "api_key=apivalue123",
  ].join(" ");
  const digest = buildDarkstarWeeklyDigest({
    generated_at: "2026-12-26T12:48:00Z",
    items: [{
      from: "alice.secret@gmail.com",
      subject_preview: injected,
      category: "scam",
      threat_type: "scam",
      intercepted: true,
      reasons: [injected],
    }],
  });
  const serialized = JSON.stringify(digest);
  assert.equal(serialized.includes("alice.secret"), false);
  for (const secret of secrets) assert.equal(serialized.includes(secret), false, secret);
  assert.equal(digest.text.includes("a***@gmail.com"), true);
  assert.equal(sanitizeDigestLine("einvoice@einvoice.nat.gov.tw"), "einvoice@einvoice.nat.gov.tw");
  assert.equal(sanitizeDigestLine("b***@gmail.com"), "b***@gmail.com");
  assert.equal(sanitizeDigestLine("x@mygov.tw"), "x***@mygov.tw");
  assert.equal(sanitizeDigestLine("x@gov.tw.evil.com"), "x***@gov.tw.evil.com");
});

test("Taipei date formatter handles offsets, midnight, and invalid input", () => {
  assert.equal(formatTaipeiDateTime("2026-12-26T12:48:00Z"), "2026/12/26 20:48");
  assert.equal(formatTaipeiDateTime("2026-12-26T16:05:00Z"), "2026/12/27 00:05");
  assert.equal(formatTaipeiDateTime("2026-12-26T08:30:00-05:00"), "2026/12/26 21:30");
  assert.equal(formatTaipeiDateTime("2026-01-02T03:04:00+08:00"), "2026/01/02 03:04");
  assert.equal(formatTaipeiDateTime("Sat, 26 Dec 2026 10:00:00 +0800"), "2026/12/26 10:00");
  assert.equal(formatTaipeiDateTime(new Date("2026-12-26T12:48:00Z")), "2026/12/26 20:48");
  for (const value of [null, undefined, "", "   ", "invalid", "昨天", "14:20", new Date("invalid")]) {
    assert.equal(formatTaipeiDateTime(value), "時間未提供");
  }
});

test("weekly digest module has no Node or external imports", () => {
  const text = fs.readFileSync(new URL("../weekly-digest.mjs", import.meta.url), "utf8");
  assert.equal(/^\s*import\s/m.test(text), false);
});
