import test from "node:test";
import assert from "node:assert/strict";
import { TONE_PRESETS, extractCoreBody, rewriteDraftWithTone } from "../tone-helper.mjs";
import { createVoiceComposeSession, processComposeTurn } from "../voice-compose-controller.mjs";

const signature = { text: "AIVAULT 開創者", autoAppend: true };
function draft() {
  return {
    recipient: { name: "王小明", role_company: "台積電", email: "ming@example.com" },
    subject: "下週合作提案",
    body: "王小明 您好：\n\n想與您討論下週合作提案。\n請提供方便的時間。\n\n謝謝您。\n暗星\n\n--\nAIVAULT 開創者",
    tone: "neutral",
    points: ["想與您討論下週合作提案。", "請提供方便的時間。"],
    attachments: [{ id: "attachment_1", name: "提案.pdf", size: 20, mime: "application/pdf", category: "document" }],
  };
}
function count(text, part) {
  return text.split(part).length - 1;
}

test("formal, warm business, and concise presets produce expected structures", () => {
  assert.deepEqual(Object.keys(TONE_PRESETS), ["formal", "warm_business", "concise"]);
  assert.equal(TONE_PRESETS.formal.label, "🎩 正式商務");
  assert.equal(TONE_PRESETS.warm_business.label, "🤝 親切專業");
  assert.equal(TONE_PRESETS.concise.label, "⚡ 簡短明快");

  const formal = rewriteDraftWithTone(draft(), "formal", signature);
  assert.equal(formal.ok, true);
  assert.ok(formal.draft.body.startsWith("王小明 您好："));
  assert.ok(formal.draft.body.includes("謹致信向您說明以下事項："));
  assert.ok(formal.draft.body.includes("敬請撥冗惠覆，順頌商祺。"));

  const warm = rewriteDraftWithTone(draft(), "warm_business", signature);
  assert.ok(warm.draft.body.startsWith("王小明 您好："));
  assert.ok(warm.draft.body.includes("向您分享與確認以下內容："));
  assert.ok(warm.draft.body.includes("期待您的回覆，祝一切順心！"));

  const concise = rewriteDraftWithTone(draft(), "concise", signature);
  assert.ok(concise.draft.body.startsWith("王小明 您好："));
  assert.ok(concise.draft.body.includes("• 想與您討論下週合作提案。\n• 請提供方便的時間。"));
  assert.ok(concise.draft.body.includes("請協助確認並回覆，謝謝！"));

  const unnamed = rewriteDraftWithTone({ ...draft(), recipient: null }, "formal", signature);
  assert.ok(unnamed.draft.body.startsWith("敬啟者 您好："));
});

test("repeated tone switching is idempotent without duplicate greetings, closings, or signatures", () => {
  let current = draft();
  const first = rewriteDraftWithTone(current, "formal", signature).draft;
  for (const tone of ["formal", "concise", "warm_business", "formal", "formal"]) {
    const result = rewriteDraftWithTone(current, tone, signature);
    assert.equal(result.ok, true);
    current = result.draft;
    assert.equal(count(current.body, "您好"), 1);
    assert.equal(count(current.body, "--\nAIVAULT 開創者"), 1);
    const closings = Object.values(TONE_PRESETS).reduce((n, p) => n + count(current.body, p.closing), 0);
    assert.equal(closings, 1);
    assert.equal(current.body.includes("暗星"), false);
    assert.equal(current.body.includes("• •"), false);
  }
  assert.equal(current.body, first.body);
});

test("extracts core content from existing signatures and generated drafts", () => {
  assert.equal(extractCoreBody(draft().body, signature.text), "想與您討論下週合作提案。\n請提供方便的時間。");
  assert.equal(
    extractCoreBody("王小明 您好：\n\n核心內容。\n\n-- \n多行簽名\n第二行", "多行簽名\n第二行"),
    "核心內容。",
  );

  let session = createVoiceComposeSession({
    userId: "alice",
    contacts: [{ name: "王小明", role_company: "台積電", email: "ming@example.com" }],
  });
  session = processComposeTurn(session, "寫信給王小明討論下週合作提案");
  for (const command of ["", "語氣再客氣一點", "簡短一點", "輕鬆一點"]) {
    if (command) session = processComposeTurn(session, command);
    const core = extractCoreBody(session.draft.body, "");
    assert.ok(core.includes("下週合作提案"), core);
    assert.equal(core.includes("暗星"), false, core);
    assert.equal(/您好|你好|嗨/.test(core), false, core);
  }
});

test("preserves recipient, attachments, subject, and signature and updates spoken summary", () => {
  const original = draft();
  const snapshot = structuredClone(original);
  const config = { ...signature };
  for (const tone of Object.keys(TONE_PRESETS)) {
    const result = rewriteDraftWithTone(original, tone, config);
    assert.equal(result.ok, true);
    assert.equal(result.tone, tone);
    assert.equal(result.tone_label, TONE_PRESETS[tone].label);
    assert.equal(result.paid_fallback, false);
    assert.deepEqual(result.draft.recipient, original.recipient);
    assert.deepEqual(result.draft.attachments, original.attachments);
    assert.equal(result.draft.subject, original.subject);
    assert.ok(result.draft.body.endsWith("\n\n--\nAIVAULT 開創者"));
    for (const part of ["王小明", "ming@example.com", original.subject, "1 個檔案", TONE_PRESETS[tone].label.slice(TONE_PRESETS[tone].label.indexOf(" ") + 1)]) {
      assert.ok(result.spoken_summary.includes(part), part);
    }
  }
  assert.deepEqual(original, snapshot);
  assert.deepEqual(config, signature);

  const disabled = rewriteDraftWithTone(original, "concise", { ...signature, autoAppend: false });
  assert.equal(disabled.draft.body.includes("AIVAULT 開創者"), false);
});

test("rejects invalid tones, missing drafts, and locked drafts", () => {
  assert.equal(rewriteDraftWithTone(draft(), "unknown", signature).code, "INVALID_TONE");
  assert.equal(rewriteDraftWithTone(draft(), "__proto__", signature).code, "INVALID_TONE");
  assert.equal(rewriteDraftWithTone(null, "formal", signature).code, "INVALID_DRAFT");
  assert.equal(rewriteDraftWithTone({ ...draft(), locked: true }, "formal", signature).code, "DRAFT_LOCKED");
});
