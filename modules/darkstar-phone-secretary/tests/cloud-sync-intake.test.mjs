import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as backend from "../../../supabase/functions/darkstar-phone-line-notify/handler.mjs";
import * as intake from "../../../supabase/functions/darkstar-phone-line-notify/intake-handler.mjs";
import * as client from "../cloud-intake-client.mjs";
import * as mailer from "../runner/darkstar-intake-mailer.mjs";
import { createMemoryStorage } from "../call-log-store.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const phoneDir = path.resolve(here, "..");
const repoRoot = path.resolve(phoneDir, "..", "..");
const fnDir = path.join(repoRoot, "supabase", "functions");
const BASE = "https://example.test/functions/v1/darkstar-phone-line-notify";
const RUNNER = { [["DARKSTAR_RUNNER", "TOKEN"].join("_")]: "runner-token-for-tests-only" };
const FAKE_GOOGLE = ["AI", "za"].join("") + "SyA1234567890abcdefghijklmnop";

function post(pathname, body, headers = {}) {
  return new Request(BASE + pathname, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
}
function get(pathname, headers = {}) {
  return new Request(BASE + pathname, { method: "GET", headers });
}
const validIntake = (extra = {}) => ({
  sourceCallId: "call_test_1",
  callerName: "王小明",
  callerEmail: "Wang@Example.com",
  callerPhone: "0912-345-678",
  message: "想了解電子書架",
  needs: "功能介紹",
  issueToResolve: "安排介紹",
  replyPreference: "email",
  website: "",
  ...extra,
});

test("POST /intake validates fields, honeypot, secrets and reports unconfigured storage honestly", async () => {
  const noRepo = await backend.handleLineNotifyRequest(post("/intake", validIntake()), {}, {});
  assert.equal(noRepo.status, 503);
  const j = await noRepo.json();
  assert.equal(j.code, "STORAGE_NOT_CONFIGURED");
  assert.equal(j.status, "NOT VERIFIED");
  assert.equal(j.paid_fallback, false);

  const repo = intake.createMemoryIntakeRepo();
  const deps = () => ({ intakeRepo: repo, intakeRateLimiter: intake.createMemoryRateLimiter() });
  const hp = await backend.handleLineNotifyRequest(post("/intake", validIntake({ website: "http://spam" })), {}, deps());
  assert.equal(hp.status, 400);
  assert.equal((await hp.json()).code, "HONEYPOT_TRIGGERED");
  const hp2 = await backend.handleLineNotifyRequest(post("/intake", validIntake({ hpField: "x" })), {}, deps());
  assert.equal((await hp2.json()).code, "HONEYPOT_TRIGGERED");
  const badEmail = await backend.handleLineNotifyRequest(post("/intake", validIntake({ callerEmail: "nope" })), {}, deps());
  assert.equal((await badEmail.json()).code, "INVALID_EMAIL");
  const tooLong = await backend.handleLineNotifyRequest(post("/intake", validIntake({ message: "字".repeat(4001) })), {}, deps());
  assert.equal((await tooLong.json()).code, "FIELD_TOO_LONG");
  const secret = await backend.handleLineNotifyRequest(post("/intake", validIntake({ message: "key " + FAKE_GOOGLE })), {}, deps());
  assert.equal(secret.status, 400);
  assert.equal((await secret.json()).code, "SECRET_CONTENT_REJECTED");
  const smtp = await backend.handleLineNotifyRequest(post("/intake", validIntake({ message: "smtp password: hunter22" })), {}, deps());
  assert.equal((await smtp.json()).code, "SECRET_CONTENT_REJECTED");
  const noId = await backend.handleLineNotifyRequest(post("/intake", validIntake({ sourceCallId: "" })), {}, deps());
  assert.equal((await noId.json()).code, "MISSING_SOURCE_CALL_ID");
  assert.equal(repo.rows.size, 0);

  const ok = await backend.handleLineNotifyRequest(post("/intake", validIntake({ unexpected: "drop" })), {}, deps());
  assert.equal(ok.status, 200);
  const oj = await ok.json();
  assert.equal(oj.stored, true);
  assert.equal(oj.emailReplyStatus, "pending_darkstar");
  assert.deepEqual(oj.strippedFields, ["unexpected"]);
  const row = [...repo.rows.values()][0];
  assert.equal(row.callerEmail, "wang@example.com");
  assert.equal("unexpected" in row, false);
  assert.equal("website" in row, false);
});

test("POST /intake rate limits at 10 requests per 10 minutes", async () => {
  const limiter = intake.createMemoryRateLimiter();
  const repo = intake.createMemoryIntakeRepo();
  let last;
  for (let i = 0; i < 10; i++) {
    last = await backend.handleLineNotifyRequest(post("/intake", validIntake({ sourceCallId: "c" + i }), { "x-forwarded-for": "203.0.113.9" }), {}, { intakeRepo: repo, intakeRateLimiter: limiter, nowMs: () => 1000 });
    assert.equal(last.status, 200);
  }
  const blocked = await backend.handleLineNotifyRequest(post("/intake", validIntake({ sourceCallId: "c11" }), { "x-forwarded-for": "203.0.113.9" }), {}, { intakeRepo: repo, intakeRateLimiter: limiter, nowMs: () => 2000 });
  assert.equal(blocked.status, 429);
  const bj = await blocked.json();
  assert.equal(bj.code, "RATE_LIMITED");
  assert.equal(bj.paid_fallback, false);
  const other = await backend.handleLineNotifyRequest(post("/intake", validIntake({ sourceCallId: "c12" }), { "cf-connecting-ip": "198.51.100.2" }), {}, { intakeRepo: repo, intakeRateLimiter: limiter, nowMs: () => 2000 });
  assert.equal(other.status, 200);
  assert.deepEqual({ ...intake.DEFAULT_INTAKE_RATE_LIMIT }, { maxRequests: 10, windowMs: 600000 });
});

test("runner routes are fail-closed and work with the correct token", async () => {
  const repo = intake.createMemoryIntakeRepo();
  await repo.createIntake(intake.normalizeIntakePayload(validIntake()).record);
  const noEnv = await backend.handleLineNotifyRequest(get("/intake/pending"), {}, { intakeRepo: repo });
  assert.equal(noEnv.status, 503);
  assert.equal((await noEnv.json()).code, "RUNNER_AUTH_NOT_CONFIGURED");
  const wrong = await backend.handleLineNotifyRequest(get("/intake/pending", { "X-Darkstar-Runner-Token": "wrong" }), RUNNER, { intakeRepo: repo });
  assert.equal(wrong.status, 401);
  const missing = await backend.handleLineNotifyRequest(get("/intake/pending"), RUNNER, { intakeRepo: repo });
  assert.equal(missing.status, 401);
  const noRepo = await backend.handleLineNotifyRequest(get("/intake/pending", { "X-Darkstar-Runner-Token": RUNNER.DARKSTAR_RUNNER_TOKEN }), RUNNER, {});
  assert.equal(noRepo.status, 503);
  assert.equal((await noRepo.json()).code, "STORAGE_NOT_CONFIGURED");

  const ok = await backend.handleLineNotifyRequest(get("/intake/pending", { "X-Darkstar-Runner-Token": RUNNER.DARKSTAR_RUNNER_TOKEN }), RUNNER, { intakeRepo: repo });
  assert.equal(ok.status, 200);
  const oj = await ok.json();
  assert.equal(oj.count, 1);
  assert.equal(oj.paid_fallback, false);
  const id = oj.items[0].id;

  const markNoEnv = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "draft_ready" }), {}, { intakeRepo: repo });
  assert.equal(markNoEnv.status, 503);
  const markWrong = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "draft_ready" }, { "X-Darkstar-Runner-Token": "x" }), RUNNER, { intakeRepo: repo });
  assert.equal(markWrong.status, 401);
  const auth = { "X-Darkstar-Runner-Token": RUNNER.DARKSTAR_RUNNER_TOKEN };
  const badStatus = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "pending_darkstar" }, auth), RUNNER, { intakeRepo: repo });
  assert.equal(badStatus.status, 400);
  const noReason = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "needs_founder_review" }, auth), RUNNER, { intakeRepo: repo });
  assert.equal((await noReason.json()).code, "MISSING_ESCALATION_REASON");
  const secret = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "draft_ready", darkstarReplyBody: FAKE_GOOGLE }, auth), RUNNER, { intakeRepo: repo });
  assert.equal((await secret.json()).code, "SECRET_CONTENT_REJECTED");
  const marked = await backend.handleLineNotifyRequest(post("/intake/" + id + "/mark-replied", { status: "needs_founder_review", escalationReason: "提及合約" }, auth), RUNNER, { intakeRepo: repo });
  assert.equal(marked.status, 200);
  assert.equal(repo.rows.get(id).emailReplyStatus, "needs_founder_review");
  const nf = await backend.handleLineNotifyRequest(post("/intake/missing/mark-replied", { status: "draft_ready" }, auth), RUNNER, { intakeRepo: repo });
  assert.equal(nf.status, 404);
});

test("existing routes remain backward compatible", async () => {
  const res = await backend.handleLineNotifyRequest(new Request(BASE + "/webhook", { method: "POST", body: "{}" }), {}, {});
  assert.equal(res.status, 503);
  assert.equal((await res.json()).code, "LINE_CHANNEL_SECRET_NOT_CONFIGURED");
});

test("cloud intake client defaults to Base 1 relay when unconfigured, and stays local after explicit clear", async () => {
  assert.equal(client.PAID_FALLBACK, false);
  assert.equal(client.CLOUD_SYNC_STATUS, "NOT VERIFIED");
  assert.equal(client.CLOUD_INTAKE_ENDPOINT_KEY, "aivault_phone_sec_cloud_intake_endpoint_v1");
  const storage = createMemoryStorage();
  let calls = 0;
  const fetchImpl = async () => {
    calls++;
    return { status: 200, json: async () => ({ ok: true, stored: true }) };
  };
  const seenDefault = [];
  const r = await client.syncIntakeToCloud({ id: "c1", message: "hi" }, { storage, fetchImpl: async (url) => { seenDefault.push(url); return { status: 200, json: async () => ({ ok: true, stored: true }) }; } });
  assert.equal(r.ok, true);
  assert.deepEqual(seenDefault, [client.DEFAULT_BASE1_RELAY_ENDPOINT + "/intake"]);
  assert.equal(calls, 0);
  assert.equal(client.setCloudIntakeEndpoint("", storage).disabled, true);
  const local = await client.syncIntakeToCloud({ id: "c1b", message: "hi" }, { storage, fetchImpl });
  assert.equal(local.mode, "local_only");
  assert.equal(calls, 0);

  for (const bad of ["http://example.com/x", "javascript:alert(1)", "ftp://localhost/x", "https://user:pw@example.com/x"]) {
    assert.equal(client.setCloudIntakeEndpoint(bad, storage).ok, false, bad);
  }
  assert.equal(client.setCloudIntakeEndpoint("https://example.test/functions/v1/darkstar-phone-line-notify/", storage).ok, true);
  assert.equal(client.getCloudIntakeEndpoint(storage), "https://example.test/functions/v1/darkstar-phone-line-notify");
  assert.equal(client.setCloudIntakeEndpoint("http://localhost:8000/fn", storage).ok, true);

  const seen = [];
  const mock = async (url, init) => {
    seen.push({ url, init });
    return { status: 200, json: async () => ({ ok: true, stored: true }) };
  };
  const synced = await client.syncIntakeToCloud({ id: "call_1", callerEmail: "A@Example.com", message: "hi", transcript: [{ text: "secret" }] }, { storage, fetchImpl: mock });
  assert.equal(synced.ok, true);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "http://localhost:8000/fn/intake");
  const sent = JSON.parse(seen[0].init.body);
  assert.equal(sent.website, "");
  assert.equal(sent.callerEmail, "a@example.com");
  assert.equal("transcript" in sent, false);
  const rejected = await client.syncIntakeToCloud({ id: "call_2", message: "key " + FAKE_GOOGLE }, { storage, fetchImpl: mock });
  assert.equal(rejected.code, "SECRET_CONTENT_REJECTED");
  assert.equal(seen.length, 1);
  const limited = await client.syncIntakeToCloud({ id: "call_3", message: "hi" }, { storage, fetchImpl: async () => ({ status: 503, json: async () => ({ ok: false, code: "STORAGE_NOT_CONFIGURED" }) }) });
  assert.equal(limited.ok, false);
  assert.match(limited.message, /NOT VERIFIED/);
});

function pendingFetch(items, calls) {
  return async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/intake/pending")) return { status: 200, json: async () => ({ ok: true, items }) };
    return { status: 200, json: async () => ({ ok: true }) };
  };
}

test("mailer dry-run previews safe replies and escalates risky items without sending", async () => {
  assert.equal(mailer.PAID_FALLBACK, false);
  assert.equal(mailer.SENDER_EMAIL, "lingyihao7@gmail.com");
  assert.equal(mailer.REPLY_MODE, "email_only");
  assert.equal(mailer.LIVE_SMTP_STATUS, "NOT VERIFIED");
  const general = { id: "g1", callerName: "王小明", callerEmail: "wang@example.com", message: "想了解電子書架", needs: "功能介紹" };
  const risky = { id: "r1", callerEmail: "risk@example.com", message: "請提供您的密碼與驗證碼，並立即匯款" };
  const urgent = { id: "u1", callerEmail: "u@example.com", message: "一般詢問", needsImmediateCallback: true };
  assert.equal(mailer.evaluateIntakeEscalation(general).escalate, false);
  assert.equal(mailer.evaluateIntakeEscalation(risky).status, "needs_founder_review");
  // 急件、合約、報價、法律諮詢不再攔截，改由暗星自動回覆
  assert.equal(mailer.evaluateIntakeEscalation(urgent).escalate, false);
  assert.equal(mailer.evaluateIntakeEscalation({ message: "legal contract payment" }).escalate, false);
  assert.equal(mailer.evaluateIntakeEscalation(risky).reason.startsWith("疑似詐騙或釣魚"), true);

  const draft = mailer.buildDarkstarAutoReplyEmail({ ...general, message: "想了解 " + FAKE_GOOGLE });
  assert.equal(draft.from, "lingyihao7@gmail.com");
  assert.equal(draft.to, "wang@example.com");
  assert.ok(!draft.body.includes(FAKE_GOOGLE));
  assert.match(draft.body, /不代表簽署合約、承諾金額/);
  assert.doesNotMatch(draft.body, /轉達開創者|交由開創者|轉呈/);
  assert.match(draft.body, /AIVAULT 暗星秘書$/);
  assert.equal(draft.no_unauthorized_commitments, true);

  const calls = [];
  let smtpCalls = 0;
  const dry = await mailer.runDarkstarIntakeMailer({
    endpoint: "https://example.test/fn",
    runnerToken: "t",
    fetchImpl: pendingFetch([general, risky, urgent], calls),
    smtpSender: async () => {
      smtpCalls++;
    },
  });
  assert.equal(dry.ok, true);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.sent, 0);
  assert.equal(dry.escalated, 1);
  assert.equal(smtpCalls, 0);
  assert.equal(calls.length, 1, "dry-run never calls mark-replied");
  assert.equal(calls[0].init.headers["X-Darkstar-Runner-Token"], "t");
  const preview = dry.report.find((r) => r.id === "g1");
  assert.equal(preview.action, "dry_run_preview");
  assert.equal(preview.preview.from, "lingyihao7@gmail.com");
});

test("mailer live send is fail-closed and never sends escalated items", async () => {
  const general = { id: "g1", callerEmail: "wang@example.com", message: "想了解電子書架" };
  const risky = { id: "r1", callerEmail: "risk@example.com", message: "請確認付款與匯款" };
  let smtpCalls = [];
  const smtpSender = async (mail) => {
    smtpCalls.push(mail);
    return { ok: true };
  };
  const base = { endpoint: "https://example.test/fn", runnerToken: "t", dryRun: false, smtpSender };
  for (const variant of [
    { env: {}, explicitFounderAuthorized: true },
    { env: { ALLOW_LIVE_SEND: "true" }, explicitFounderAuthorized: false },
    { env: { ALLOW_LIVE_SEND: "true" }, explicitFounderAuthorized: true, smtpSender: undefined },
  ]) {
    const calls = [];
    const r = await mailer.runDarkstarIntakeMailer({ ...base, ...variant, fetchImpl: pendingFetch([general], calls) });
    assert.equal(r.code, "LIVE_SEND_BLOCKED_FAIL_CLOSED");
    assert.equal(calls.length, 0);
  }
  assert.equal(smtpCalls.length, 0);

  const calls = [];
  const live = await mailer.runDarkstarIntakeMailer({ ...base, env: { ALLOW_LIVE_SEND: "true" }, explicitFounderAuthorized: true, fetchImpl: pendingFetch([general, risky], calls) });
  assert.equal(live.ok, true);
  assert.equal(live.sent, 1);
  assert.equal(smtpCalls.length, 1);
  assert.equal(smtpCalls[0].to, "wang@example.com");
  const marks = calls.filter((c) => c.url.includes("/mark-replied"));
  assert.equal(marks.length, 2);
  assert.ok(marks.some((c) => c.url.includes("/intake/r1/") && JSON.parse(c.init.body).status === "needs_founder_review"));
  assert.ok(marks.some((c) => c.url.includes("/intake/g1/") && JSON.parse(c.init.body).status === "sent_confirmed"));
});

test("SQL draft includes Phase B columns, review status, owner RLS and revert", () => {
  const sql = fs.readFileSync(path.join(phoneDir, "sql", "001_phone_secretary_intake_draft.sql"), "utf8");
  for (const col of ["source_channel text not null default 'line_web'", "reply_mode text not null default 'email_only'", "darkstar_reply_subject", "darkstar_reply_body", "darkstar_replied_at timestamptz", "escalation_reason"]) {
    assert.ok(sql.includes(col), col);
  }
  assert.ok(sql.includes("'needs_founder_review'"));
  assert.ok(sql.includes("check (reply_mode in ('email_only', 'none'))"));
  assert.ok((sql.match(/\(select auth\.uid\(\)\) = owner_user_id/g) || []).length >= 4);
  assert.match(sql, /enable row level security/);
  assert.match(sql, /DOWN \/ REVERT/);
  assert.match(sql, /DRAFT ONLY/);
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(sql));
});

test("security audit: no secrets, unsafe sinks, CDN, or new Edge Function directory", () => {
  const files = [
    path.join(phoneDir, "cloud-intake-client.mjs"),
    path.join(phoneDir, "runner", "darkstar-intake-mailer.mjs"),
    path.join(phoneDir, "caller.html"),
    path.join(phoneDir, "caller-ui.js"),
    path.join(phoneDir, "index.html"),
    path.join(phoneDir, "index-ui.js"),
    path.join(fnDir, "darkstar-phone-line-notify", "intake-handler.mjs"),
    path.join(fnDir, "darkstar-phone-line-notify", "handler.mjs"),
  ];
  const sinks = ["inner" + "HTML", "outer" + "HTML", "insertAdjacent" + "HTML", "document." + "write", "ev" + "al(", "new " + "Function("];
  for (const f of files) {
    const src = fs.readFileSync(f, "utf8");
    for (const s of sinks) assert.ok(!src.includes(s), path.basename(f) + " " + s);
    assert.ok(!/https?:\/\/cdn\.|unpkg\.com|jsdelivr\.net/.test(src), path.basename(f) + " cdn");
    assert.ok(!/AIza[0-9A-Za-z_-]{20,}|ghp_[0-9A-Za-z]{20,}/.test(src));
    assert.ok(!new RegExp("paid_fallback\\s*[:=]\\s*" + "true").test(src));
  }
  const dirs = fs.readdirSync(fnDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  assert.ok(!dirs.some((d) => /intake|cloud-sync|mailer/i.test(d)), "no new Edge Function directory");
  assert.ok(fs.existsSync(path.join(fnDir, "darkstar-phone-line-notify", "intake-handler.mjs")));
  for (const page of ["caller.html", "index.html"]) assert.ok(fs.readFileSync(path.join(phoneDir, page), "utf8").includes("NOT VERIFIED（本機模式，跨裝置雲端同步尚未部署）"));
});
