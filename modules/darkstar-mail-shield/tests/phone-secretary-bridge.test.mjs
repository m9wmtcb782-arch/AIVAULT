import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as core from "../../darkstar-phone-secretary/secretary-core.mjs";
import * as logs from "../../darkstar-phone-secretary/call-log-store.mjs";
import * as bridge from "../phone-secretary-bridge.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const mailDir = path.resolve(here, "..");
const phoneDir = path.resolve(mailDir, "..", "darkstar-phone-secretary");
const sqlPath = path.join(phoneDir, "sql", "001_phone_secretary_intake_draft.sql");

function memStore() {
  const storage = logs.createMemoryStorage();
  return { storage, store: logs.createCallLogStore({ storage }) };
}

test("extractContactDetails finds emails and Taiwan phone numbers", () => {
  assert.deepEqual(core.REPLY_PREFERENCES, ["email", "phone", "line", "none"]);
  assert.deepEqual(core.EMAIL_REPLY_STATUSES, ["pending_darkstar", "draft_ready", "sent_confirmed", "not_requested"]);
  assert.equal(core.extractContactDetails("電話 0912-345-678").phone, "0912-345-678");
  assert.equal(core.extractContactDetails("0912345678").phone, "0912345678");
  assert.equal(core.extractContactDetails("手機 +886-912-345-678").phone, "+886-912-345-678");
  assert.equal(core.extractContactDetails("公司 02-2345-6789").phone, "02-2345-6789");
  assert.equal(core.extractContactDetails("(02) 2345-6789").phone, "(02) 2345-6789");
  assert.equal(core.extractContactDetails("03-1234567").phone, "03-1234567");
  const both = core.extractContactDetails("我是王小明，信箱 Wang.Ming@Example.COM，電話 0912-345-678");
  assert.equal(both.email, "wang.ming@example.com");
  assert.equal(both.phone, "0912-345-678");
  assert.equal(core.isValidEmail("a.b@example.com"), true);
  assert.equal(core.isValidEmail("not-an-email"), false);
  assert.equal(core.isValidEmail("a@b"), false);
});

test("structured summary adds intake fields and keeps existing fields", () => {
  const s = core.createSecretarySession();
  s.start();
  s.receiveCallerUtterance("我是王小明");
  s.receiveCallerUtterance("請寄到 wang@example.com，電話 0912-345-678");
  const summary = s.hangup().summary;
  for (const k of ["taipeiTime", "callerName", "contactInfo", "fields", "classification", "darkstarAssessment", "paid_fallback"]) assert.ok(k in summary, k);
  assert.equal(summary.callerEmail, "wang@example.com");
  assert.equal(summary.callerPhone, "0912-345-678");
  assert.equal(summary.replyPreference, "email");
  assert.equal(summary.emailReplyStatus, "pending_darkstar");
  assert.equal(summary.paid_fallback, false);

  const none = core.buildStructuredCallSummary({ fields: { callerName: "無名", contactInfo: "0900-000-000" }, transcript: [] });
  assert.equal(none.replyPreference, "none");
  assert.equal(none.emailReplyStatus, "not_requested");
  const explicit = core.buildStructuredCallSummary({ callerEmail: "x@example.com", replyPreference: "phone" });
  assert.equal(explicit.replyPreference, "phone");
  assert.equal(explicit.emailReplyStatus, "not_requested");
});

test("call log store keeps legacy records compatible and supports intake updates", () => {
  const { storage, store } = memStore();
  storage.setItem(logs.STORAGE_KEY, JSON.stringify({ version: 1, calls: [
    { id: "legacy1", createdAt: "2026-12-20T01:00:00Z", callerName: "舊來電", contactInfo: "信箱 legacy@example.com / 02-2345-6789", category: "work", transcript: [] },
  ] }));
  const legacy = store.getCall("legacy1");
  assert.equal(legacy.callerName, "舊來電");
  assert.equal(legacy.callerEmail, "legacy@example.com");
  assert.equal(legacy.callerPhone, "02-2345-6789");
  assert.equal(legacy.emailReplyStatus, "pending_darkstar");
  assert.equal(legacy.status, "pending");

  const upd = store.updateCallRecord("legacy1", { needs: "需要報價說明", issueToResolve: "確認時程", message: "請回信" });
  assert.equal(upd.ok, true);
  assert.equal(store.getCall("legacy1").needs, "需要報價說明");
  assert.equal(store.updateCallRecord("legacy1", { callerEmail: "bad" }).code, "INVALID_EMAIL");
  assert.equal(store.updateEmailReplyStatus("legacy1", "draft_ready").record.emailReplyStatus, "draft_ready");
  assert.equal(store.updateEmailReplyStatus("legacy1", "bogus").ok, false);
  const cleared = store.updateCallRecord("legacy1", { callerEmail: "" });
  assert.equal(cleared.record.callerEmail, "", "manual clearing is not overwritten by extraction");
  assert.equal(store.updateCallRecord("missing", {}).code, "NOT_FOUND");

  const demos = logs.createDemoCallRecords();
  assert.ok(demos.every((d) => d.isDemo && d.demoLabel === "示範資料"));
  const partner = demos.find((d) => d.callerEmail === "demo.partner@example.com");
  assert.ok(partner);
  assert.equal(partner.replyPreference, "email");
  assert.equal(partner.emailReplyStatus, "pending_darkstar");
});

test("bridge reads queue, filters statuses and syncs status back", () => {
  assert.equal(bridge.PAID_FALLBACK, false);
  assert.equal(bridge.LIVE_SMTP_STATUS, "NOT VERIFIED");
  assert.equal(bridge.PHONE_SECRETARY_STORAGE_KEY, logs.STORAGE_KEY);
  const { storage, store } = memStore();
  store.loadDemoCalls();
  storage.setItem(logs.STORAGE_KEY, JSON.stringify({ version: 1, calls: [
    ...JSON.parse(storage.getItem(logs.STORAGE_KEY)).calls,
    { id: "legacy2", createdAt: "2026-12-21T01:00:00Z", callerName: "舊", contactInfo: "legacy2@example.com", transcript: [] },
    { id: "noemail", createdAt: "2026-12-21T01:00:00Z", callerName: "無信箱", contactInfo: "0912-000-000", transcript: [] },
  ] }));
  let q = bridge.loadPhoneSecretaryEmailQueue(storage);
  const ids = q.items.map((i) => i.id);
  assert.ok(ids.includes("demo_email_partner"));
  assert.ok(ids.includes("legacy2"), "legacy record email extracted");
  assert.ok(!ids.includes("noemail"));
  assert.ok(!ids.includes("demo_urgent"));

  assert.equal(bridge.updatePhoneCallReplyStatus("demo_email_partner", "draft_ready", storage).ok, true);
  assert.equal(store.getCall("demo_email_partner").emailReplyStatus, "draft_ready");
  assert.equal(bridge.updatePhoneCallReplyStatus("demo_email_partner", "sent_confirmed", storage).ok, true);
  assert.equal(store.getCall("demo_email_partner").emailReplyStatus, "sent_confirmed", "Phone Secretary sees synced status");
  q = bridge.loadPhoneSecretaryEmailQueue(storage);
  assert.ok(!q.items.some((i) => i.id === "demo_email_partner"));
  q = bridge.loadPhoneSecretaryEmailQueue(storage, { includeSent: true });
  assert.ok(q.items.some((i) => i.id === "demo_email_partner" && i.emailReplyStatus === "sent_confirmed"));
  assert.equal(bridge.updatePhoneCallReplyStatus("demo_email_partner", "not_requested", storage).ok, false);
  assert.equal(bridge.updatePhoneCallReplyStatus("nope", "draft_ready", storage).code, "NOT_FOUND");
});

test("Dark Star reply draft is safe, signed, guarded and never auto-sent", () => {
  const d = bridge.buildDarkstarEmailReplyDraft({
    id: "c1", callerName: "王小明", callerEmail: "Wang@Example.com", message: "想了解電子書架", needs: "功能介紹", issueToResolve: "安排介紹",
    createdAt: "2026-12-27T00:30:00Z", isDemo: false,
  });
  assert.equal(d.ok, true);
  assert.equal(d.to, "wang@example.com");
  assert.match(d.subject, /^【AIVAULT 暗星秘書回覆】關於您的來電留言：/);
  assert.match(d.body, /^王小明 您好：/);
  assert.match(d.body, /2026\/12\/27 08:30（台北時間）/);
  assert.match(d.body, /不代表開創者簽署合約、承諾金額或任何法律義務/);
  assert.match(d.body, /AIVAULT 暗星秘書$/);
  assert.equal(d.no_unauthorized_commitments, true);
  assert.equal(d.paid_fallback, false);
  assert.equal(d.liveSmtpStatus, "NOT VERIFIED");
  assert.equal(d.autoSend, false);
  assert.ok(d.mailtoUrl.startsWith("mailto:wang@example.com?subject="));
  assert.ok(!/%0A/.test(d.mailtoUrl) || /%0D%0A/.test(d.mailtoUrl));

  const fk = ["AI", "za"].join("") + "SyA1234567890abcdefghij";
  const ghp = ["gh", "p_"].join("") + "abcdefghijklmnop";
  const evil = bridge.buildDarkstarEmailReplyDraft({ id: "c2", callerEmail: "a@example.com", callerName: "測試", message: "key " + fk + " " + ghp + " " + ["Bea", "rer "].join("") + "abcdef123456 password: hunter22" });
  for (const s of [fk, ghp, "hunter22"]) assert.ok(!evil.body.includes(s), "scrubbed " + s.slice(0, 4));
  const commit = bridge.buildDarkstarEmailReplyDraft({ id: "c3", callerEmail: "a@example.com", message: "我們同意簽約並承諾付款" });
  assert.equal(commit.no_unauthorized_commitments, true);
  assert.equal(commit.guardrailApplied, true);
  assert.ok(!commit.body.includes("我們同意簽約"));
  const injected = bridge.buildDarkstarEmailReplyDraft({ id: "c4", callerEmail: "a@example.com\r\nBcc: x@example.com" });
  assert.equal(injected.ok, false);
  assert.equal(bridge.buildDarkstarEmailReplyDraft({ id: "c5", callerEmail: "" }).ok, false);
});

test("SQL draft is review-only, has RLS owner policies and a revert section", () => {
  const sql = fs.readFileSync(sqlPath, "utf8");
  assert.match(sql, /DRAFT ONLY — DO NOT AUTO-EXECUTE WITHOUT FOUNDER APPROVAL/);
  assert.match(sql, /darkstar-cloud-runner/);
  assert.match(sql, /create table if not exists public\.aivault_phone_secretary_intake/);
  assert.match(sql, /enable row level security/);
  assert.ok((sql.match(/\(select auth\.uid\(\)\) = owner_user_id/g) || []).length >= 4);
  assert.match(sql, /idx_phone_sec_intake_owner_status/);
  assert.match(sql, /idx_phone_sec_intake_source_call/);
  assert.match(sql, /DOWN \/ REVERT/);
  assert.match(sql, /-- drop table if exists public\.aivault_phone_secretary_intake;/);
  assert.ok(!/to\s+anon/i.test(sql.replace(/revoke all[^;]*from anon;/i, "")));
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|password\s*=/i.test(sql));
});

test("security audit for new bridge and intake files", () => {
  const files = [
    path.join(mailDir, "phone-secretary-bridge.mjs"),
    path.join(mailDir, "phone-secretary-bridge-ui.js"),
    path.join(mailDir, "mail-shield-page.html"),
    ...["secretary-core.mjs", "call-log-store.mjs", "caller-ui.js", "caller.html", "index-ui.js", "index.html"].map((n) => path.join(phoneDir, n)),
  ];
  const sinks = ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML", "document." + "write", "ev" + "al(", "new " + "Function("];
  const cdns = ["https://" + "cdn.", "unpkg" + ".com", "jsdelivr" + ".net", "cdnjs" + ".cloudflare.com"];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const s of [...sinks, ...cdns]) assert.ok(!src.includes(s), path.basename(f) + " contains " + s);
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z]{20,}/.test(src), path.basename(f) + " secret-like");
    assert.ok(!new RegExp("paid_fallback\\s*[:=]\\s*" + "true").test(src), path.basename(f));
  }
  const html = fs.readFileSync(path.join(mailDir, "mail-shield-page.html"), "utf8");
  assert.ok(html.includes("📞 來自 AIVAULT 電話秘書的待回信件"));
  assert.ok(html.includes("NOT VERIFIED（本機草稿模式，尚未自動寄出）"));
  assert.ok(html.includes("我已檢視收件人信箱與草稿內容，確認未越權承諾且由我親自處理寄送"));
});
