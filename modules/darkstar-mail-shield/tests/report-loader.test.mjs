import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runImapShieldScan } from "../imap-shield-bridge.mjs";
import {
  validateAndParseShieldReport,
  applyUserFeedbackToImportedEmail,
  getImportedReportStorageKey,
  saveImportedReport,
  loadImportedReport,
  clearImportedReport,
  MAX_REPORT_BYTES,
  exportFeedbackBackup,
  validateAndParseFeedbackBackup,
} from "../report-loader.mjs";

async function generate() {
  return runImapShieldScan([
    { uid: 1, messageId: "<one@example.com>", from: "notice@installment.example", subject: "解除分期通知", body: "請立即匯款解除分期。" },
    { uid: 2, from: "invoice@billing.example", subject: "附件", body: "請查看", attachments: ["invoice.pdf.exe"] },
    { uid: 3, from: "security@login-check.example", subject: "驗證", body: "請登入", spf: "fail" },
    { uid: 4, from: "notice@esunbank.com.tw", subject: "帳單", body: "帳單", replyTo: "other@evil.example" },
    { uid: 5, from: "notice@tax.gov.tw", subject: "政府通知", body: "通知", spf: "pass", dkim: "pass", dmarc: "pass" },
    { uid: 6, from: "ming@example.com", subject: "明天會議", body: "討論重點" },
  ], { semantic: { enabled: false } });
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (key) => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => { data.set(key, String(value)); },
    removeItem: (key) => { data.delete(key); },
  };
}

test("generated shield report parses and preserves classification", async () => {
  const source = await generate();
  source.read_only_imap = true;
  for (const input of [source, JSON.stringify(source)]) {
    const result = validateAndParseShieldReport(input);
    assert.equal(result.ok, true);
    assert.equal(result.report.paid_fallback, false);
    assert.equal(result.report.read_only_imap, true);
    assert.equal(result.report.emails.length, 6);
    result.report.emails.forEach((email, index) => {
      const original = source.items[index];
      assert.equal(email.source, "real_scan_report");
      for (const key of ["official_verified", "threat_type", "risk_score", "reasons", "semantic_mode", "paid_fallback"]) {
        assert.deepEqual(email.imported_classification[key], original[key]);
      }
    });
    assert.equal(result.report.emails[0].from, "n***@installment.example");
    assert.equal(result.report.emails[0].messageId, "<one@example.com>");
    assert.equal(result.report.emails[0].body.includes("請立即匯款解除分期。"), false);
  }
});

test("malformed and invalid reports are rejected", async () => {
  assert.equal(validateAndParseShieldReport("{bad").code, "MALFORMED_JSON");
  for (const input of [null, [], "null", "[]", {}, { paid_fallback: false, items: {} }]) {
    const result = validateAndParseShieldReport(input);
    assert.equal(result.ok, false);
    assert.equal(result.code, "INVALID_SCHEMA");
  }
  const source = await generate();
  for (const change of [
    { risk_score: -1 }, { risk_score: 101 }, { risk_score: "10" },
    { category: "unknown" }, { threat_type: "unknown" }, { intercepted: "yes" },
  ]) {
    const copy = structuredClone(source);
    Object.assign(copy.items[0], change);
    assert.equal(validateAndParseShieldReport(copy).code, "INVALID_SCHEMA");
  }
  assert.equal(validateAndParseShieldReport(" ".repeat(MAX_REPORT_BYTES + 1)).code, "INVALID_SCHEMA");
  const cyclic = { paid_fallback: false, items: [] };
  cyclic.self = cyclic;
  assert.equal(validateAndParseShieldReport(cyclic).ok, false);
});

test("secret keys and secret values are rejected recursively", async () => {
  const source = await generate();
  for (const key of ["appPassword", "DARKSTAR_MAIL_PASS", "apiKey", "token", "password", "refresh_token", "authorization", "service_role", "private_key"]) {
    const copy = structuredClone(source);
    copy.items[0].nested = { [key]: "hidden" };
    const result = validateAndParseShieldReport(copy);
    assert.equal(result.ok, false, key);
    assert.equal(result.code, "SECRET_DETECTED", key);
  }
  for (const value of [
    "gsk_" + "a".repeat(12),
    "AIza" + "b".repeat(16),
    "ghp_" + "c".repeat(16),
    "sk-" + "d".repeat(16),
    "Bearer " + "e".repeat(16),
    "eyJ" + "f".repeat(16) + ".eyJ" + "g".repeat(16),
  ]) {
    const copy = structuredClone(source);
    copy.items[0].reasons.push("value " + value);
    const result = validateAndParseShieldReport(JSON.stringify(copy));
    assert.equal(result.ok, false);
    assert.equal(result.code, "SECRET_DETECTED");
    assert.equal(result.error.includes(value), false);
  }
});

test("paid fallback reports are rejected", async () => {
  const source = await generate();
  source.paid_fallback = true;
  assert.equal(validateAndParseShieldReport(source).code, "PAID_FALLBACK_FORBIDDEN");
  source.paid_fallback = false;
  source.items[0].paid_fallback = true;
  assert.equal(validateAndParseShieldReport(source).code, "PAID_FALLBACK_FORBIDDEN");
});

test("imported reports are stored separately per user and revalidated", async () => {
  const storage = memoryStorage();
  const parsed = validateAndParseShieldReport(await generate());
  assert.equal(parsed.ok, true);
  assert.equal(saveImportedReport(" User-A ", parsed.report, storage).ok, true);
  assert.equal(getImportedReportStorageKey(" User-A "), getImportedReportStorageKey("user-a"));
  assert.notEqual(getImportedReportStorageKey("user-a"), getImportedReportStorageKey("user-b"));
  assert.deepEqual(loadImportedReport("user-a", storage), parsed.report);
  assert.equal(loadImportedReport("user-b", storage), null);

  const second = validateAndParseShieldReport({ paid_fallback: false, items: [] });
  assert.equal(saveImportedReport("user-b", second.report, storage).ok, true);
  assert.equal(clearImportedReport("user-a", storage).ok, true);
  assert.equal(loadImportedReport("user-a", storage), null);
  assert.equal(loadImportedReport("user-b", storage).emails.length, 0);

  storage.setItem(getImportedReportStorageKey("user-b"), JSON.stringify({ paid_fallback: true, items: [] }));
  assert.equal(loadImportedReport("user-b", storage), null);
});

test("feedback updates imported mail while preserving hard safety locks", async () => {
  const { report } = validateAndParseShieldReport(await generate());
  const [scam, virus, auth, reply, , normal] = report.emails;

  const trusted = applyUserFeedbackToImportedEmail(scam, { trustedSenders: [scam.sender_key], blockedSenders: [] });
  assert.equal(trusted.imported_classification.intercepted, false);
  assert.equal(trusted.imported_classification.threat_type, "none");
  assert.equal(trusted.imported_classification.user_trusted, true);
  assert.equal(trusted.imported_classification.reasons.includes("使用者個人信任寄件者"), true);
  assert.equal(scam.imported_classification.intercepted, true);

  const blocked = applyUserFeedbackToImportedEmail(normal, { trustedSenders: [], blockedSenders: [normal.sender_key] });
  assert.equal(blocked.imported_classification.intercepted, true);
  assert.equal(blocked.imported_classification.category, "scam");
  assert.equal(blocked.imported_classification.threat_type, "scam");
  assert.equal(blocked.imported_classification.risk_score >= 85, true);

  for (const email of [virus, auth, reply]) {
    const result = applyUserFeedbackToImportedEmail(email, { trustedSenders: [email.sender_key] });
    assert.equal(result.imported_classification.intercepted, true);
    assert.equal(result.imported_classification.user_trusted, false);
  }
  assert.equal(applyUserFeedbackToImportedEmail(virus, { trustedSenders: [virus.sender_key] }).imported_classification.threat_type, "virus");
});

test("report loader and UI avoid unsafe HTML, evaluation, and CDNs", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  for (const name of ["report-loader.mjs", "mail-shield-ui.js", "mail-shield-page.html"]) {
    const text = fs.readFileSync(path.join(root, name), "utf8");
    assert.equal(/\binnerHTML\b/.test(text), false, name);
    assert.equal(/\bouterHTML\b/.test(text), false, name);
    assert.equal(/insertAdjacentHTML/.test(text), false, name);
    assert.equal(/\beval\s*\(/.test(text), false, name);
    assert.equal(/cdn\.|cdnjs|unpkg\.com|jsdelivr/i.test(text), false, name);
  }
  const html = fs.readFileSync(path.join(root, "mail-shield-page.html"), "utf8");
  assert.equal(html.includes('accept=".json,application/json"'), true);
});


test("imported feedback targets one sender among multiple senders on the same domain", async () => {
  const source = await runImapShieldScan([
    { uid: 1, from: "alice.one@gmail.com", subject: "通知一", body: "請立即匯款解除分期。" },
    { uid: 2, from: "bob.two@gmail.com", subject: "通知二", body: "請立即匯款解除分期。" },
  ], { semantic: { enabled: false } });
  const parsed = validateAndParseShieldReport(source);
  assert.equal(parsed.ok, true);
  const [alice, bob] = parsed.report.emails;
  assert.equal(alice.from, "a***@gmail.com");
  assert.equal(bob.from, "b***@gmail.com");
  assert.equal(alice.sender_key, source.items[0].sender_key);
  assert.equal(alice.sender_hash, source.items[0].sender_hash);
  assert.equal(alice.sender_masked, "a***@gmail.com");

  const feedback = { trustedSenders: [alice.sender_key], blockedSenders: [] };
  const a = applyUserFeedbackToImportedEmail(alice, feedback).imported_classification;
  const b = applyUserFeedbackToImportedEmail(bob, feedback).imported_classification;
  assert.equal(a.user_trusted, true);
  assert.equal(a.intercepted, false);
  assert.equal(b.user_trusted, false);
  assert.equal(b.intercepted, true);

  const shared = applyUserFeedbackToImportedEmail(alice, { trustedSenders: ["sender@gmail.com", alice.from] });
  assert.equal(shared.imported_classification.intercepted, true);

  const storage = memoryStorage();
  assert.equal(saveImportedReport("u1", parsed.report, storage).ok, true);
  assert.deepEqual(loadImportedReport("u1", storage), parsed.report);

  const legacy = structuredClone(source);
  for (const item of legacy.items) {
    delete item.sender_key;
    delete item.sender_masked;
    delete item.sender_hash;
  }
  const old = validateAndParseShieldReport(legacy);
  assert.equal(old.ok, true);
  assert.equal(old.report.emails[0].from, "sender@gmail.com");
  assert.equal(old.report.emails[0].sender_key, undefined);
  assert.equal(applyUserFeedbackToImportedEmail(old.report.emails[0], { trustedSenders: ["sender@gmail.com"] }).imported_classification.user_trusted, true);

  for (const change of [
    { sender_hash: "invalid" },
    { sender_key: "hash:000000000000@gmail.com" },
    { sender_masked: "alice.one@gmail.com" },
    { sender_key: null },
  ]) {
    const bad = structuredClone(source);
    Object.assign(bad.items[0], change);
    assert.equal(validateAndParseShieldReport(bad).code, "INVALID_SCHEMA");
  }
});

test("feedback backup export and validation round trip", () => {
  const key = "hash:0123456789ab@gmail.com";
  const exported = exportFeedbackBackup("user-a", {
    trustedSenders: ["  Alice@Example.com ", "alice@example.com", key],
    blockedSenders: ["bad@example.com", "BAD@example.com"],
    corrections: [{ email: key, action: "trust", at: "2026-12-26T10:00:00.000Z" }],
    unrelated: "not exported",
  });
  assert.equal(exported.schema_version, "1.0");
  assert.equal(exported.kind, "mail_shield_feedback_backup");
  assert.equal(exported.paid_fallback, false);
  assert.deepEqual(exported.trustedSenders, ["alice@example.com", key]);
  assert.deepEqual(exported.blockedSenders, ["bad@example.com"]);
  assert.equal("unrelated" in exported, false);
  const parsed = validateAndParseFeedbackBackup(JSON.stringify(exported));
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.backup, {
    trustedSenders: exported.trustedSenders,
    blockedSenders: exported.blockedSenders,
    corrections: exported.corrections,
    exported_at: exported.exported_at,
    paid_fallback: false,
  });
});

test("invalid and secret-containing feedback backups are rejected", () => {
  const base = exportFeedbackBackup("user-a", { trustedSenders: [], blockedSenders: [], corrections: [] });
  assert.equal(validateAndParseFeedbackBackup("{bad").code, "MALFORMED_JSON");
  assert.equal(validateAndParseFeedbackBackup({ ...base, kind: "other" }).code, "INVALID_SCHEMA");
  assert.equal(validateAndParseFeedbackBackup({ ...base, paid_fallback: true }).code, "PAID_FALLBACK_FORBIDDEN");
  assert.equal(validateAndParseFeedbackBackup({ ...base, trustedSenders: "a@example.com" }).ok, false);
  assert.equal(validateAndParseFeedbackBackup({ ...base, trustedSenders: ["<script>"] }).ok, false);
  assert.equal(validateAndParseFeedbackBackup({ ...base, blockedSenders: Array(5001).fill("a@example.com") }).ok, false);
  assert.equal(validateAndParseFeedbackBackup({ ...base, corrections: [{ email: "a@example.com", action: "delete", at: "x" }] }).ok, false);

  for (const extra of [
    { password: "hidden" },
    { nested: { appPassword: "hidden" } },
    { apiKey: "hidden" },
    { token: "hidden" },
    { trustedSenders: ["gsk_" + "a".repeat(12)] },
    { note: "AIza" + "b".repeat(16) },
    { note: "ghp_" + "c".repeat(16) },
    { note: "sk-" + "d".repeat(16) },
    { note: "Bearer " + "e".repeat(16) },
    { note: "eyJ" + "f".repeat(16) + ".eyJ" + "g".repeat(16) },
  ]) {
    const result = validateAndParseFeedbackBackup({ ...base, ...extra });
    assert.equal(result.ok, false);
    assert.equal(result.code, "SECRET_DETECTED");
  }
  assert.throws(() => exportFeedbackBackup("user-a", { trustedSenders: ["gsk_" + "a".repeat(12)] }));
});
