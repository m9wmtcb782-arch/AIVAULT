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
    assert.equal(result.report.emails[0].from, "sender@installment.example");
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

  const trusted = applyUserFeedbackToImportedEmail(scam, { trustedSenders: [scam.from], blockedSenders: [] });
  assert.equal(trusted.imported_classification.intercepted, false);
  assert.equal(trusted.imported_classification.threat_type, "none");
  assert.equal(trusted.imported_classification.user_trusted, true);
  assert.equal(trusted.imported_classification.reasons.includes("使用者個人信任寄件者"), true);
  assert.equal(scam.imported_classification.intercepted, true);

  const blocked = applyUserFeedbackToImportedEmail(normal, { trustedSenders: [], blockedSenders: [normal.from] });
  assert.equal(blocked.imported_classification.intercepted, true);
  assert.equal(blocked.imported_classification.category, "scam");
  assert.equal(blocked.imported_classification.threat_type, "scam");
  assert.equal(blocked.imported_classification.risk_score >= 85, true);

  for (const email of [virus, auth, reply]) {
    const result = applyUserFeedbackToImportedEmail(email, { trustedSenders: [email.from] });
    assert.equal(result.imported_classification.intercepted, true);
    assert.equal(result.imported_classification.user_trusted, false);
  }
  assert.equal(applyUserFeedbackToImportedEmail(virus, { trustedSenders: [virus.from] }).imported_classification.threat_type, "virus");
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
