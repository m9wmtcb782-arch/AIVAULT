import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalizeAppPassword,
  validateAppPassword,
  classifyEmail,
  summarizeWithFreeAi,
  createTwoStepDeleteGuard,
  buildAnonymizedScamSignal,
} from "../classifier-engine.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("app password strips spaces and rejects invalid formats without leaking raw value", () => {
  const spaced = "abcd efgh ijkl mnop";
  assert.equal(normalizeAppPassword(spaced), "abcdefghijklmnop");
  const ok = validateAppPassword(spaced);
  assert.equal(ok.valid, true);
  assert.equal(ok.normalizedLength, 16);
  assert.equal(JSON.stringify(ok).includes("abcdefghijklmnop"), false);
  assert.equal(JSON.stringify(ok).includes(spaced), false);

  for (const bad of ["", "short", "abcdefghijklmnopq", "abcd-efgh-ijkl-mn", "abcd efgh ijkl mno!"]) {
    const result = validateAppPassword(bad);
    assert.equal(result.valid, false);
    const dumped = JSON.stringify(result);
    if (bad) assert.equal(dumped.includes(bad.replace(/\s+/g, "")), false);
  }
});

test("five categories classify Traditional Chinese fixtures", () => {
  const scam = classifyEmail({
    from: "alert@bank-safe-account.example",
    replyTo: "pay@other-wallet.example",
    subject: "帳號將停權，請立即匯款",
    body: "請立即匯款到安全帳戶 https://bit.ly/x",
    attachments: ["invoice.pdf.exe"],
    spf: "fail",
  });
  assert.equal(scam.category, "scam");
  assert.equal(scam.recommended_action, "quarantine");
  assert.equal(scam.paid_fallback, false);

  const bank = classifyEmail({
    from: "notice@esunbank.example",
    subject: "銀行通知：本月對帳單已產生",
    body: "您的信用卡帳單已可查看。",
  });
  assert.equal(bank.category, "bank");
  assert.equal(bank.recommended_action, "keep");

  const school = classifyEmail({
    from: "office@school.example",
    subject: "學校通知：期末成績與家長座談",
    body: "請家長查看本學期成績。",
  });
  assert.equal(school.category, "school");
  assert.equal(school.recommended_action, "keep");

  const ads = classifyEmail({
    from: "promo@shop.example",
    subject: "限時優惠 newsletter",
    body: "本週折扣。請取消訂閱 unsubscribe。",
  });
  assert.equal(ads.category, "ads");
  assert.equal(ads.recommended_action, "trash_pending_confirm");

  const general = classifyEmail({
    from: "ming@example.com",
    subject: "明天會議資料",
    body: "附件是明天會議的討論重點。",
  });
  assert.equal(general.category, "general");
  assert.equal(general.recommended_action, "keep");
  for (const item of [scam, bank, school, ads, general]) {
    assert.equal(Number.isInteger(item.risk_score), true);
    assert.equal(item.risk_score >= 0 && item.risk_score <= 100, true);
    assert.notEqual(item.recommended_action, "permanent_delete");
  }
});

test("hard rules boost risk with Traditional Chinese reasons", () => {
  const base = classifyEmail({ from: "a@example.com", subject: "hello", body: "hi" });
  const auth = classifyEmail({ from: "a@example.com", subject: "hello", body: "hi", spf: "fail", dkim: "softfail", dmarc: "none" });
  assert.equal(auth.risk_score > base.risk_score, true);
  assert.equal(auth.reasons.some((r) => r.includes("寄件驗證失敗")), true);

  const mismatch = classifyEmail({ from: "a@example.com", replyTo: "b@evil.example", subject: "hello", body: "hi" });
  assert.equal(mismatch.risk_score > base.risk_score, true);
  assert.equal(mismatch.reasons.some((r) => r.includes("Reply-To")), true);

  const black = classifyEmail({ from: "x@bank-safe-account.example", subject: "hello", body: "hi" });
  assert.equal(black.reasons.some((r) => r.includes("黑名單")), true);

  const short = classifyEmail({ from: "a@example.com", subject: "hello", body: "see https://tinyurl.com/abc" });
  assert.equal(short.reasons.some((r) => r.includes("短網址")), true);

  const attach = classifyEmail({ from: "a@example.com", subject: "hello", body: "file", attachments: ["a.exe", "b.scr", "c.zip"] });
  assert.equal(attach.reasons.some((r) => r.includes("危險附件")), true);

  const urgent = classifyEmail({ from: "a@example.com", subject: "urgent wire", body: "verify immediately, account suspended" });
  assert.equal(urgent.reasons.some((r) => r.includes("緊急")), true);
});

test("two-step delete cannot bypass selection or confirmation and never permanently deletes", () => {
  const guard = createTwoStepDeleteGuard();
  const noSelect = guard.requestMoveToTrash([]);
  assert.equal(noSelect.ok, false);
  const early = guard.confirmMoveToTrash({ confirmed: true, confirmationToken: "nope" });
  assert.equal(early.ok, false);

  const step1 = guard.requestMoveToTrash(["m1", "m2"]);
  assert.equal(step1.ok, true);
  const badToken = guard.confirmMoveToTrash({ confirmed: true, confirmationToken: "wrong" });
  assert.equal(badToken.ok, false);
  const noFlag = guard.confirmMoveToTrash({ confirmed: false, confirmationToken: step1.confirmationToken });
  assert.equal(noFlag.ok, false);
  const done = guard.confirmMoveToTrash({ confirmed: true, confirmationToken: step1.confirmationToken });
  assert.equal(done.ok, true);
  assert.equal(done.status, "moved_to_trash");
  assert.equal(done.permanent_delete, false);
  assert.equal(done.recoverable, true);
});

test("anonymized scam signal excludes personal content", () => {
  const email = {
    from: "Victim Name <alice.secret@bank-safe-account.example>",
    to: "bob.private@hotmail.com",
    replyTo: "other@evil-reply.example",
    subject: "私密主旨 0912345678",
    body: "正文內容 0912-345-678 token=abc",
    messageId: "<secret-message-id@example>",
    attachments: ["photo.jpg.exe"],
    spf: "fail",
  };
  const classification = classifyEmail(email);
  const signal = buildAnonymizedScamSignal(email, classification);
  const dumped = JSON.stringify(signal);
  assert.equal(signal.sender_domain, "bank-safe-account.example");
  for (const leak of ["alice.secret", "bob.private", "私密主旨", "正文內容", "0912345678", "0912-345-678", "secret-message-id", "Victim Name"]) {
    assert.equal(dumped.includes(leak), false, leak);
  }
  assert.equal(signal.paid_fallback, false);
});

test("paid_fallback stays false and paid attempts are rejected", async () => {
  const classified = classifyEmail({ subject: "一般" }, { paid_fallback: true });
  assert.equal(classified.paid_fallback, false);
  const rejected = await summarizeWithFreeAi({ subject: "一般" }, { paid_fallback: true });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.paid_fallback, false);
  const adapterPaid = await summarizeWithFreeAi({ subject: "一般" }, {
    paid_fallback: false,
    adapter: async () => ({ summary: "paid", paid_fallback: true }),
  });
  assert.equal(adapterPaid.ok, false);
  assert.equal(adapterPaid.paid_fallback, false);
  const local = await summarizeWithFreeAi({ subject: "一般" }, { paid_fallback: false });
  assert.equal(local.paid_fallback, false);
  assert.equal(typeof local.ai_summary, "string");
});

test("static security checks on page, ui, and draft sql", () => {
  const html = fs.readFileSync(path.join(root, "mail-shield-page.html"), "utf8");
  const ui = fs.readFileSync(path.join(root, "mail-shield-ui.js"), "utf8");
  const engine = fs.readFileSync(path.join(root, "classifier-engine.mjs"), "utf8");
  const sql = fs.readFileSync(path.join(root, "migrations/20261226_mail_shield_rls_draft.sql"), "utf8");
  for (const [name, text] of [["html", html], ["ui", ui], ["engine", engine]]) {
    assert.equal(/\binnerHTML\b/.test(text), false, name + " innerHTML");
    assert.equal(/\bouterHTML\b/.test(text), false, name + " outerHTML");
    assert.equal(/insertAdjacentHTML/.test(text), false, name + " insertAdjacentHTML");
    assert.equal(/\beval\s*\(/.test(text), false, name + " eval");
  }
  assert.equal(/<script[^>]+src=["']http/i.test(html), false);
  assert.equal(/cdn\./i.test(html), false);
  assert.equal(/plaintext|app_password text|password text/i.test(sql), false);
  assert.equal(sql.includes("encrypted_app_password_ciphertext"), true);
  for (const table of ["mail_shield_accounts", "mail_shield_scan_logs", "mail_shield_scam_signals"]) {
    assert.equal(sql.includes("alter table public." + table + " enable row level security"), true);
    assert.equal(sql.includes("alter table public." + table + " force row level security"), true);
  }
});

test("gmail mobile ui structure and security invariants", () => {
  const html = fs.readFileSync(path.join(root, "mail-shield-page.html"), "utf8");
  const ui = fs.readFileSync(path.join(root, "mail-shield-ui.js"), "utf8");
  assert.equal(html.includes("<title>信箱衛士</title>"), true);
  assert.equal(html.includes("✉️ 信箱衛士"), true);
  assert.equal(html.includes('id="searchPill"'), true);
  assert.equal(html.includes('id="navDrawer"'), true);
  assert.equal(html.includes('id="filterPills"'), true);
  assert.equal(html.includes('id="batchToolbar"'), true);
  assert.equal(html.includes('id="readingView"'), true);
  assert.equal(html.includes('id="aiBanner"'), true);
  assert.equal(html.includes("🔍 立即掃描"), true);
  assert.equal(html.includes('href="../../aivault-home.html"'), true);
  assert.equal(html.includes("https://myaccount.google.com/security"), true);
  assert.equal(html.includes("https://myaccount.google.com/apppasswords"), true);
  assert.equal(html.includes("還原至收件匣") || ui.includes("還原至收件匣"), true);
  assert.equal(ui.includes("requestMoveToTrash"), true);
  assert.equal(ui.includes("confirmMoveToTrash"), true);
  assert.equal(ui.includes("buildAnonymizedScamSignal"), true);
  assert.equal(/paid_fallback:\s*false/.test(ui), true);
  for (const text of [html, ui]) {
    assert.equal(/\binnerHTML\b/.test(text), false);
    assert.equal(/\bouterHTML\b/.test(text), false);
    assert.equal(/insertAdjacentHTML/.test(text), false);
    assert.equal(/\beval\s*\(/.test(text), false);
  }
  assert.equal(/<script[^>]+src=["']http/i.test(html), false);
  assert.equal(/cdn\./i.test(html), false);
});
