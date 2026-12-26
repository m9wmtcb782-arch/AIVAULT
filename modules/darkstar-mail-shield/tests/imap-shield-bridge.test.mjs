import test from "node:test";
import assert from "node:assert/strict";
import { classifyEmail } from "../classifier-engine.mjs";
import {
  parseAuthenticationResultsHeader,
  normalizeImapMessage,
  redactSecrets,
  runImapShieldScan,
  MAX_PROCESSED_KEYS,
} from "../imap-shield-bridge.mjs";

const CLEAN_AUTH = "mx.google.com; dkim=pass header.i=@example.com; spf=pass smtp.mailfrom=example.com; dmarc=pass";

function mail(uid, extra = {}) {
  return {
    uid,
    messageId: "<Message-" + uid + "@Example.com>",
    from: "ming@example.com",
    subject: "明天會議資料",
    body: "這是明天會議的討論重點。",
    date: "2026-12-26T10:00:00+08:00",
    authenticationResults: CLEAN_AUTH,
    ...extra,
  };
}

function mockFetch(provider = "groq", verdict = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const content = JSON.stringify({
      threat_type: "phishing",
      confidence: 90,
      risk_delta: 20,
      summary: "疑似釣魚內容",
      reasons: ["語意分析發現可疑要求"],
      ...verdict,
    });
    const data = provider === "groq"
      ? { choices: [{ message: { content } }] }
      : { candidates: [{ content: { parts: [{ text: content }] } }] };
    return { ok: true, status: 200, json: async () => data };
  };
  return { calls, fetchImpl };
}

function assertNoPaid(value) {
  if (Array.isArray(value)) {
    value.forEach(assertNoPaid);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "paid_fallback") assert.equal(item, false);
      assertNoPaid(item);
    }
  }
}

test("authentication results are parsed and failures reach the classifier", async () => {
  assert.deepEqual(
    parseAuthenticationResultsHeader("mx.google.com; dkim=PASS header.d=example.com; spf=FAIL (sender; rejected); dmarc=fail"),
    { spf: "fail", dkim: "pass", dmarc: "fail" },
  );
  assert.deepEqual(parseAuthenticationResultsHeader(""), { spf: null, dkim: null, dmarc: null });
  assert.deepEqual(
    parseAuthenticationResultsHeader("spf=softfail; dkim=neutral; dmarc=none"),
    { spf: "softfail", dkim: "neutral", dmarc: "none" },
  );
  assert.deepEqual(
    parseAuthenticationResultsHeader("spf=temperror; dkim=permerror"),
    { spf: "temperror", dkim: "permerror", dmarc: null },
  );
  const normalized = normalizeImapMessage(mail(1, {
    from: "notice@esunbank.com.tw",
    authenticationResults: "spf=fail; dkim=pass; dmarc=fail",
    spf: "pass",
  }));
  const classified = classifyEmail(normalized);
  assert.equal(classified.intercepted, true);
  assert.equal(classified.official_verified, false);
  assert.equal(classified.reasons.some((reason) => reason.includes("spf=fail")), true);

  const report = await runImapShieldScan([mail(1, {
    from: "notice@tax.gov.tw",
    authenticationResults: "spf=fail; dkim=pass; dmarc=fail",
  })], { semantic: { enabled: false } });
  assert.equal(report.items[0].intercepted, true);
  assert.equal(report.items[0].official_verified, false);
});

test("IMAP normalization derives unseen status and stable dedup keys", () => {
  const normalized = normalizeImapMessage({
    uid: 7,
    messageId: "  <ABC@Example.COM>  ",
    from: { value: [{ name: "Ming", address: "ming@example.com" }] },
    replyTo: [{ address: "ming@example.com" }],
    subject: "通知",
    date: new Date("2026-12-26T00:00:00Z"),
    body: "內容",
    attachments: [{ filename: "a.pdf", content: "not copied" }],
  });
  assert.equal(normalized.dedup_key, "<abc@example.com>");
  assert.equal(normalized.from, "Ming <ming@example.com>");
  assert.equal(normalized.replyTo, "ming@example.com");
  assert.equal(normalized.date, "2026-12-26T00:00:00.000Z");
  assert.deepEqual(normalized.attachments, ["a.pdf"]);
  assert.equal(normalized.is_unseen, true);
  assert.equal(normalizeImapMessage({ uid: 0 }).dedup_key, "uid:0");
  assert.equal(normalizeImapMessage({ uid: 8, flags: new Set(["\\Seen"]) }).is_unseen, false);
  assert.equal(normalizeImapMessage({ uid: 9, unseen: false }).is_unseen, false);
});

test("verified official mail skips semantic analysis", async () => {
  const mock = mockFetch();
  const report = await runImapShieldScan([
    mail(1, { from: "einvoice@einvoice.nat.gov.tw" }),
    mail(2, { from: "notice@tax.gov.tw" }),
    mail(3, { from: "notice@esunbank.com.tw" }),
    mail(4, { from: "bill@cht.com.tw" }),
  ], { semantic: { provider: "groq", apiKey: "test-placeholder", fetchImpl: mock.fetchImpl } });
  assert.equal(report.schema_version, "1.0");
  assert.equal(report.summary.scanned_count, 4);
  assert.equal(report.summary.counts.official_verified, 4);
  assert.equal(report.summary.counts.bank, 1);
  assert.equal(report.summary.semantic_calls_made, 0);
  assert.equal(mock.calls.length, 0);
  for (const item of report.items) {
    assert.equal(item.official_verified, true);
    assert.equal(item.intercepted, false);
    assert.equal(item.semantic_mode, "skipped_official_verified");
  }
});

test("scam, phishing, and virus messages are classified and intercepted", async () => {
  const report = await runImapShieldScan([
    mail(1, { from: "notice@installment.example", body: "請立即匯款解除分期。" }),
    mail(2, { from: "security@login-check.example", body: "請登入 https://bit.ly/fake", authenticationResults: "spf=fail; dkim=fail" }),
    mail(3, { attachments: [{ filename: "invoice.pdf.exe" }] }),
    mail(4),
  ], { semantic: { enabled: false } });
  assert.deepEqual(report.items.map((item) => item.threat_type), ["scam", "phishing", "virus", "none"]);
  assert.equal(report.summary.counts.scam, 1);
  assert.equal(report.summary.counts.phishing, 1);
  assert.equal(report.summary.counts.virus, 1);
  assert.equal(report.summary.counts.general, 1);
  assert.equal(report.summary.intercepted_total, 3);
  assert.deepEqual(report.intercepted_items, report.items.slice(0, 3));
  assert.equal(report.summary.semantic_calls_made, 0);
});

test("per-user trusted and blocked senders are honored without bypassing hard threats", async () => {
  const report = await runImapShieldScan([
    mail(1, { from: "friend@trusted.example", body: "請立即匯款。" }),
    mail(2, { from: "blocked@example.com" }),
    mail(3, { from: "friend@trusted.example", attachments: ["file.exe"] }),
    mail(4, { from: "friend@trusted.example", authenticationResults: "spf=fail" }),
  ], {
    trustedSenders: ["friend@trusted.example"],
    blockedSenders: ["blocked@example.com"],
    semantic: { enabled: false },
  });
  assert.equal(report.items[0].intercepted, false);
  assert.equal(report.items[0].user_trusted, true);
  assert.equal(report.items[1].intercepted, true);
  assert.equal(report.items[1].threat_type, "scam");
  assert.equal(report.items[2].intercepted, true);
  assert.equal(report.items[2].threat_type, "virus");
  assert.equal(report.items[3].intercepted, true);

  const otherUser = await runImapShieldScan([mail(2, { from: "blocked@example.com" })], { semantic: { enabled: false } });
  assert.equal(otherUser.items[0].intercepted, false);
});

test("mocked Groq and Gemini verdicts are merged", async () => {
  for (const provider of ["groq", "gemini"]) {
    const mock = mockFetch(provider);
    const report = await runImapShieldScan([mail(1)], {
      semantic: { provider, apiKey: "test-placeholder", fetchImpl: mock.fetchImpl },
    });
    assert.equal(mock.calls.length, 1);
    assert.equal(report.summary.semantic_calls_made, 1);
    assert.equal(report.summary.semantic_fallback_count, 0);
    assert.equal(report.items[0].semantic_mode, "free_ai_semantic");
    assert.equal(report.items[0].threat_type, "phishing");
    assert.equal(report.items[0].intercepted, true);
    assert.equal(report.items[0].reasons.includes("語意分析發現可疑要求"), true);
    assertNoPaid(report);
  }
});

test("missing keys and quota errors fall back honestly and paid requests are refused", async () => {
  const mock = mockFetch();
  const missing = await runImapShieldScan([mail(1)], { semantic: { provider: "groq", fetchImpl: mock.fetchImpl } });
  assert.equal(missing.items[0].semantic_mode, "rule_only_fallback");
  assert.equal(missing.items[0].semantic_reason, "missing_api_key");
  assert.equal(missing.summary.semantic_fallback_count, 1);
  assert.equal(mock.calls.length, 0);

  for (const provider of ["groq", "gemini"]) {
    let calls = 0;
    const quota = await runImapShieldScan([mail(1)], {
      semantic: {
        provider,
        apiKey: "test-placeholder",
        fetchImpl: async () => { calls += 1; return { ok: false, status: 429, json: async () => ({}) }; },
      },
    });
    assert.equal(calls, 1);
    assert.equal(quota.items[0].semantic_mode, "rule_only_fallback");
    assert.equal(quota.items[0].semantic_reason, "quota_exhausted_429");
    assert.equal(quota.summary.semantic_fallback_count, 1);
    assertNoPaid(quota);
  }

  for (const semantic of [
    { provider: "groq", apiKey: "test-placeholder", fetchImpl: mock.fetchImpl, paid_fallback: true },
    { provider: "openai", apiKey: "test-placeholder", fetchImpl: mock.fetchImpl },
  ]) {
    const refused = await runImapShieldScan([mail(1)], { semantic });
    assert.equal(refused.items[0].semantic_mode, "rule_only_fallback");
    assertNoPaid(refused);
  }
  assert.equal(mock.calls.length, 0);
  assertNoPaid(missing);
});

test("read messages are skipped and subsequent scans deduplicate", async () => {
  const mock = mockFetch("groq", { threat_type: "none", risk_delta: 0 });
  const semantic = { provider: "groq", apiKey: "test-placeholder", fetchImpl: mock.fetchImpl };
  const messages = [
    mail(1),
    mail(2, { messageId: "" }),
    mail(3, { flags: ["\\Seen"] }),
    mail(4, { unseen: false }),
  ];
  const state = { processedKeys: [] };
  const first = await runImapShieldScan(messages, { state, semantic });
  assert.equal(first.summary.total_input, 4);
  assert.equal(first.summary.scanned_count, 2);
  assert.equal(first.summary.skipped_read_count, 2);
  assert.equal(first.summary.semantic_calls_made, 2);
  assert.deepEqual(first.next_state.processed_keys, ["<message-1@example.com>", "uid:2"]);
  assert.deepEqual(state, { processedKeys: [] });

  const second = await runImapShieldScan([
    mail(10, { messageId: "  <MESSAGE-1@EXAMPLE.COM> " }),
    mail(2, { messageId: "" }),
  ], { state: first.next_state, semantic });
  assert.equal(second.summary.skipped_duplicate_count, 2);
  assert.equal(second.summary.scanned_count, 0);
  assert.equal(second.summary.semantic_calls_made, 0);
  assert.equal(mock.calls.length, 2);

  const legacy = await runImapShieldScan(messages.slice(0, 2), {
    state: { processedMessageIds: ["<MESSAGE-1@example.com>"], processedUids: ["2"] },
    semantic,
  });
  assert.equal(legacy.summary.skipped_duplicate_count, 2);

  const all = await runImapShieldScan(messages.slice(2), { unseenOnly: false, semantic: { enabled: false } });
  assert.equal(all.summary.scanned_count, 2);

  const duplicates = await runImapShieldScan([mail(5), mail(6, { messageId: mail(5).messageId })], { semantic: { enabled: false } });
  assert.equal(duplicates.summary.scanned_count, 1);
  assert.equal(duplicates.summary.skipped_duplicate_count, 1);
});

test("deduplication state remains bounded", async () => {
  const processedKeys = Array.from({ length: MAX_PROCESSED_KEYS }, (_, i) => "old-" + i);
  const report = await runImapShieldScan([mail(1), mail(2)], {
    state: { processedKeys },
    semantic: { enabled: false },
  });
  assert.equal(report.next_state.processed_keys.length, MAX_PROCESSED_KEYS);
  assert.equal(report.next_state.processed_keys.includes("old-0"), false);
  assert.equal(report.next_state.processed_keys.at(-1), "<message-2@example.com>");
});

test("reports and deduplication state never contain secrets", async () => {
  const appPassword = "CANARY_APP_PASS_16CH";
  const apiKey = "gsk_canary_bridge_secret_999";
  const extra = "runtime-private-value";
  const mock = mockFetch("groq", {
    summary: "回傳 " + appPassword,
    reasons: ["模型回傳 " + apiKey + " " + extra],
  });
  const report = await runImapShieldScan([
    mail(1, {
      messageId: "<" + appPassword + "@example.com>",
      subject: "主旨 " + appPassword + " " + apiKey,
      body: "內容 " + extra,
      attachments: [appPassword + ".exe"],
    }),
    mail(2, {
      subject: "AIzaExampleToken123 ghp_ExampleToken123 sk-ExampleToken123 Bearer abc.def.ghi",
    }),
  ], {
    appPassword,
    redactValues: [extra],
    state: { processedKeys: ["previous-" + apiKey] },
    semantic: { provider: "groq", apiKey, fetchImpl: mock.fetchImpl },
  });
  const serialized = JSON.stringify(report);
  for (const secret of [appPassword, apiKey, extra, "AIzaExampleToken123", "ghp_ExampleToken123", "sk-ExampleToken123", "abc.def.ghi"]) {
    assert.equal(serialized.toLowerCase().includes(secret.toLowerCase()), false, secret);
  }
  for (const call of mock.calls) {
    assert.equal(call.init.body.includes(appPassword), false);
    assert.equal(call.init.body.includes(apiKey), false);
  }
  assert.equal(report.items[0].threat_type, "virus");
  assert.equal("body" in report.items[0], false);
  assert.equal(redactSecrets("value a+b(c)", ["a+b(c)"]), "value [REDACTED]");
  assertNoPaid(report);
});


import { createHash as identityHash } from "node:crypto";
import { buildSenderIdentity } from "../imap-shield-bridge.mjs";

test("sender identities distinguish personal senders without exposing their addresses", async () => {
  const report = await runImapShieldScan([
    mail(1, { from: "Alice <Alice.One@Gmail.com>" }),
    mail(2, { from: "bob.two@gmail.com" }),
    mail(3, { from: "財政部 <einvoice@einvoice.nat.gov.tw>" }),
  ], { semantic: { enabled: false } });
  const [alice, bob, official] = report.items;
  const hash = (value) => identityHash("sha256").update(value).digest("hex").slice(0, 12);
  assert.equal(alice.sender_hash, hash("alice.one@gmail.com"));
  assert.equal(bob.sender_hash, hash("bob.two@gmail.com"));
  assert.notEqual(alice.sender_hash, bob.sender_hash);
  assert.equal(alice.sender_key, "hash:" + alice.sender_hash + "@gmail.com");
  assert.equal(bob.sender_key, "hash:" + bob.sender_hash + "@gmail.com");
  assert.equal(alice.sender_masked, "a***@gmail.com");
  assert.equal(bob.sender_masked, "b***@gmail.com");
  assert.equal(official.official_verified, true);
  assert.equal(official.sender_key, "einvoice@einvoice.nat.gov.tw");
  assert.equal(official.sender_masked, "einvoice@einvoice.nat.gov.tw");
  const serialized = JSON.stringify(report).toLowerCase();
  assert.equal(serialized.includes("alice.one"), false);
  assert.equal(serialized.includes("bob.two"), false);
  assert.deepEqual(buildSenderIdentity("unknown"), { sender_key: null, sender_masked: null, sender_hash: null });
});

test("later scans honor hashed sender feedback", async () => {
  const alice = buildSenderIdentity("alice.one@gmail.com", false);
  const report = await runImapShieldScan([
    mail(1, { from: "alice.one@gmail.com", body: "請立即匯款解除分期。" }),
    mail(2, { from: "bob.two@gmail.com", body: "請立即匯款解除分期。" }),
    mail(3, { from: "alice.one@gmail.com", attachments: ["a.exe"] }),
  ], { trustedSenders: [alice.sender_key], semantic: { enabled: false } });
  assert.equal(report.items[0].user_trusted, true);
  assert.equal(report.items[0].intercepted, false);
  assert.equal(report.items[1].intercepted, true);
  assert.equal(report.items[2].intercepted, true);
  assert.equal(report.items[2].threat_type, "virus");
});
