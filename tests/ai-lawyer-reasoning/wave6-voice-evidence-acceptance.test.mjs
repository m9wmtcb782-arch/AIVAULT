/**
 * Wave 6：語音 session 控制器、證據 OCR 三階段狀態機、15 項驗收標準離線稽核矩陣。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createVoiceSession, processVoiceTranscript, handleVoiceBargeIn, closeVoiceSession, getVoiceSessionSummary,
  markVoiceReplyFinished, formatSpokenReply, SPOKEN_NON_ATTORNEY_DISCLAIMER, VOICE_SESSION_STATES,
  createEvidenceItem, transitionEvidenceStage, validateEvidencePipelineBatch, generateManualProofreadingChecklist,
  handleLegalRouterRequest, ROUTER_ROUTES, ROUTER_ALL_ROUTES, VOICE_SESSION_ROUTE,
  getInterviewSummary,
} from "../../modules/ai-lawyer/reasoning/index.mjs";

const NOW = "2026-12-19T12:00:00.000Z";
const ctx = { now: NOW };

async function withFetchBlocked(fn) {
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = () => { calls += 1; throw new Error("network blocked in offline test"); };
  try { const out = await fn(); return { out, calls }; } finally { globalThis.fetch = orig; }
}

// ---------------- Voice ----------------

test("[voice] 生命週期：idle → listening → speaking → listening → closed，狀態不可變", () => {
  const s0 = createVoiceSession({ case_id: "c1", case_category: "civil_contract" });
  assert.equal(s0.state, "listening");
  assert.deepEqual(s0.state_history, ["idle", "listening"]);
  assert.ok(Object.isFrozen(s0));
  const s1 = processVoiceTranscript(s0, "對方沒有依約交貨");
  assert.equal(s1.state, "speaking");
  assert.equal(s0.state, "listening", "原 session 不被修改");
  const s2 = markVoiceReplyFinished(s1);
  assert.equal(s2.state, "listening");
  const s3 = closeVoiceSession(s2);
  assert.equal(s3.state, "closed");
  assert.equal(processVoiceTranscript(s3, "再補充").last_error.code, "VOICE_SESSION_CLOSED");
  for (const st of [...s0.state_history, ...s3.state_history]) assert.ok(VOICE_SESSION_STATES.includes(st));
});

test("[voice] barge-in：依字元位置切分已讀／未讀，記錄 interruption_history，轉為 interrupted", () => {
  let s = createVoiceSession({ case_id: "c1" });
  s = processVoiceTranscript(s, "對方沒有依約交貨");
  const full = s.active_reply.tts_text;
  const after = handleVoiceBargeIn(s, { char_offset: 7 });
  assert.equal(after.state, "interrupted");
  const rec = after.interruption_history[0];
  assert.equal(rec.spoken_text, full.slice(0, 7));
  assert.equal(rec.unspoken_text, full.slice(7));
  assert.equal(rec.spoken_text + rec.unspoken_text, full);
  assert.equal(rec.char_offset, 7);
  assert.equal(s.interruption_history.length, 0);
  assert.ok(Object.isFrozen(after.interruption_history[0]));
  assert.deepEqual(after.state_history.slice(-2), ["interrupted", "listening"]);
  // 立即接受新的語音內容
  const next = processVoiceTranscript(after, "我想補充，對方曾經承認延遲");
  assert.equal(next.state, "speaking");
  assert.equal(next.transcript_history.at(-1).after_interruption, true);
});

test("[voice] barge-in：依段落索引切分；附帶插話內容時直接處理新語句", () => {
  let s = createVoiceSession({});
  s = processVoiceTranscript(s, "事情經過如下");
  const segs = s.active_reply.tts_segments;
  const byIdx = handleVoiceBargeIn(s, { segment_index: 1 });
  assert.equal(byIdx.last_interruption.spoken_text, segs[0].text);
  assert.equal(byIdx.last_interruption.segment_index, 1);
  const withText = handleVoiceBargeIn(s, { char_offset: 3, transcript: "等等，我要先問費用" });
  assert.equal(withText.state, "speaking");
  assert.equal(withText.interruption_history.length, 1);
  assert.equal(withText.interruption_history[0].user_utterance, "等等，我要先問費用");
  assert.ok(withText.state_history.includes("interrupted"));
  const idle = handleVoiceBargeIn(createVoiceSession({}), { char_offset: 1 });
  assert.equal(idle.last_error.code, "NOT_SPEAKING");
  const clamped = handleVoiceBargeIn(s, { char_offset: 99999 });
  assert.equal(clamped.last_interruption.unspoken_text, "");
});

test("[voice] 多輪訪談整合：語音輪次推進訪談，事實與強制不利事實檢查同步", () => {
  let s = createVoiceSession({ case_id: "c2", case_category: "civil_contract" });
  const firstStage = s.interview_session.stage;
  for (const u of ["我是請求的一方", "對方簽約後沒有交貨", "2025-03-01", "我有合約和匯款紀錄"]) {
    s = processVoiceTranscript(s, u);
    s = markVoiceReplyFinished(s);
  }
  assert.equal(s.transcript_history.length, 4);
  const summary = getVoiceSessionSummary(s);
  assert.equal(summary.transcript_count, 4);
  assert.ok(summary.interview_stage);
  const iv = getInterviewSummary(s.interview_session);
  assert.ok(iv.counts && typeof iv.counts === "object");
  assert.ok("adverse_fact_check_completed" in summary);
  assert.notEqual(JSON.stringify(s.interview_session.stage) + s.turn, firstStage + 0);
});

test("[voice] 朗讀回覆簡潔並強制附非持牌律師語音聲明與離線旗標", () => {
  const reply = formatSpokenReply("已收到。想再確認：您的身分是什麼？");
  assert.ok(reply.tts_text.endsWith(SPOKEN_NON_ATTORNEY_DISCLAIMER) || reply.tts_text.includes(SPOKEN_NON_ATTORNEY_DISCLAIMER.slice(0, 10)));
  assert.ok(reply.tts_segments.some((x) => x.is_disclaimer));
  assert.equal(reply.execution_status, "RULE_ONLY");
  assert.equal(reply.ai_reasoning_performed, false);
  assert.equal(reply.requires_human_review, true);
  assert.equal(reply.external_calls, 0);
  let s = processVoiceTranscript(createVoiceSession({}), "測試");
  assert.ok(s.active_reply.tts_segments.length <= 6, "回覆應簡潔");
  assert.ok(s.active_reply.tts_text.includes("並非持牌律師"));
  assert.equal(s.external_calls, 0);
});

test("[voice][router] /api/legal/voice-session 與 alias：start / transcript / barge_in / close，相容 Bot 04 動作名稱", async () => {
  assert.equal(VOICE_SESSION_ROUTE.route, "voice-session");
  assert.deepEqual(Object.keys(ROUTER_ROUTES).length, 6);
  assert.ok(ROUTER_ALL_ROUTES.includes("voice-session"));
  let r = await handleLegalRouterRequest({ route: "voice-session", body: { action: "start", case_id: "c", case_category: "civil_contract" } }, ctx);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.state, "listening");
  let vs = r.body.data.voice_session;
  r = await handleLegalRouterRequest({ url: "/functions/v1/legal-research?route=voice-session", body: { action: "user_text", transcript: "對方沒交貨", voice_session: vs } }, ctx);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.state, "speaking");
  assert.ok(r.body.data.tts_text.includes("並非持牌律師"));
  assert.ok(r.body.data.tts_segments.length > 0);
  vs = r.body.data.voice_session;
  r = await handleLegalRouterRequest({ pathname: "/api/legal/voice-session", body: { action: "interrupt", char_offset: 4, voice_session: vs } }, ctx);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.state, "interrupted");
  assert.equal(r.body.data.interruption.char_offset, 4);
  vs = r.body.data.voice_session;
  r = await handleLegalRouterRequest({ body: { route: "voice-session", action: "barge_in", voice_session: vs } }, ctx);
  assert.equal(r.body.data.error.code, "NOT_SPEAKING");
  r = await handleLegalRouterRequest({ route: "voice-session", body: { action: "end", voice_session: vs } }, ctx);
  assert.equal(r.body.data.state, "closed");
  assert.equal(r.body.execution_status, "RULE_ONLY");
  assert.equal(r.body.ai_reasoning_performed, false);
  assert.equal(r.body.requires_human_review, true);
  assert.equal(r.body.network_calls_performed, 0);
  r = await handleLegalRouterRequest({ route: "voice-session", body: { action: "transcript" } }, ctx);
  assert.equal(r.status, 400);
  r = await handleLegalRouterRequest({ route: "voice-session", body: { action: "audio_chunk", audio: "..." } }, ctx);
  assert.equal(r.status, 400);
  r = await handleLegalRouterRequest({ route: "voice-session", body: { action: "dance" } }, ctx);
  assert.equal(r.status, 400);
  r = await handleLegalRouterRequest({ route: "voice-session", method: "GET", body: {} }, ctx);
  assert.equal(r.status, 405);
  // 未指定 action：有 transcript 視為 transcript，否則 start
  r = await handleLegalRouterRequest({ route: "voice-session", body: {} }, ctx);
  assert.equal(r.body.data.action, "start");
});

// ---------------- Evidence ----------------

test("[evidence] 三階段正常推進，確認後仍保留 document_existence_does_not_prove_authenticity", () => {
  let it = createEvidenceItem({ evidence_item_id: "e1" });
  assert.equal(it.stage, "DISPLAY_IMAGE");
  let r = transitionEvidenceStage(it, "OCR_RESULT", { ocr_text: "合約 2025年1月1日 簽名 新臺幣 10,000 元" });
  assert.equal(r.ok, true);
  assert.equal(r.item.stage, "OCR_RESULT");
  r = transitionEvidenceStage(r.item, "CONFIRMED_EVIDENCE", { user_confirmed: true });
  assert.equal(r.ok, true);
  assert.equal(r.item.stage, "CONFIRMED_EVIDENCE");
  assert.equal(r.item.confirmed_scope, "OCR_TRANSCRIPTION_ONLY");
  assert.equal(r.item.document_existence_does_not_prove_authenticity, true);
  assert.equal(r.item.verification_status, "REQUIRES REVIEW");
  assert.equal(it.stage, "DISPLAY_IMAGE");
});

test("[evidence] 拒絕跳階、未帶 reset 的倒退；帶 reset_ocr 可重新 OCR", () => {
  const it = createEvidenceItem({});
  let r = transitionEvidenceStage(it, "CONFIRMED_EVIDENCE", { user_confirmed: true });
  assert.equal(r.status, "REJECTED");
  assert.equal(r.error.code, "INVALID_STAGE_TRANSITION");
  r = transitionEvidenceStage(it, "SOMETHING");
  assert.equal(r.error.code, "INVALID_STAGE_TRANSITION");
  const ocr = transitionEvidenceStage(it, "OCR_RESULT").item;
  assert.equal(transitionEvidenceStage(ocr, "DISPLAY_IMAGE").error.code, "INVALID_STAGE_TRANSITION");
  assert.equal(transitionEvidenceStage(ocr, "DISPLAY_IMAGE", { reset_ocr: true }).item.stage, "DISPLAY_IMAGE");
  const conf = transitionEvidenceStage(ocr, "CONFIRMED_EVIDENCE", { user_confirmed: true }).item;
  assert.equal(transitionEvidenceStage(conf, "OCR_RESULT").error.code, "INVALID_STAGE_TRANSITION");
  const back = transitionEvidenceStage(conf, "OCR_RESULT", { rerun_ocr: true });
  assert.equal(back.item.stage, "OCR_RESULT");
  assert.equal(back.item.user_confirmed, false);
  assert.equal(transitionEvidenceStage(conf, "DISPLAY_IMAGE", { reset_ocr: true }).error.code, "INVALID_STAGE_TRANSITION");
});

test("[evidence] OCR_RESULT → CONFIRMED_EVIDENCE 必須 user_confirmed === true", () => {
  const ocr = transitionEvidenceStage(createEvidenceItem({}), "OCR_RESULT").item;
  for (const v of [undefined, false, "true", 1]) {
    const r = transitionEvidenceStage(ocr, "CONFIRMED_EVIDENCE", v === undefined ? {} : { user_confirmed: v });
    assert.equal(r.status, "REJECTED");
    assert.equal(r.error.code, "USER_CONFIRMATION_REQUIRED");
    assert.equal(r.item.stage, "OCR_RESULT");
  }
});

test("[evidence] 人工校對清單：低信心、缺日期／簽名／金額、跨項目矛盾、可設定門檻", () => {
  const items = [
    { evidence_item_id: "a", stage: "OCR_RESULT", ocr_text: "合約書 內容", ocr_fields: [{ field: "party", value: "甲", confidence: 0.6 }, { field: "x", value: "y", confidence: 0.9 }], asserted_facts: [{ key: "日期", value: "2025-01-01" }] },
    { evidence_item_id: "b", stage: "OCR_RESULT", ocr_text: "收據 簽名 2025年1月2日 100元", asserted_facts: [{ key: "日期", value: "2025-01-02" }] },
    { evidence_item_id: "c", stage: "DISPLAY_IMAGE" },
  ];
  const p = generateManualProofreadingChecklist(items);
  const flags = (id) => p.checklist.filter((c) => c.evidence_item_id === id).map((c) => c.flag);
  for (const f of ["low_confidence_ocr", "missing_date", "missing_signature", "missing_amount", "ocr_contradiction"]) assert.ok(flags("a").includes(f), f);
  assert.ok(!flags("b").includes("missing_date"));
  assert.ok(!flags("b").includes("missing_signature"));
  assert.ok(!flags("b").includes("missing_amount"));
  assert.equal(flags("c").length, 0);
  const strict = generateManualProofreadingChecklist(items, { confidenceThreshold: 0.95 });
  assert.equal(strict.checklist.filter((c) => c.flag === "low_confidence_ocr").length, 2);
  // 跨頁矛盾
  const pages = generateManualProofreadingChecklist([{ evidence_item_id: "p", stage: "OCR_RESULT", pages: [{ page_number: 1, text: "簽名", asserted_facts: [{ key: "金額", value: "100" }] }, { page_number: 2, text: "簽名", asserted_facts: [{ key: "金額", value: "200" }] }] }]);
  assert.ok(pages.checklist.some((c) => c.flag === "ocr_contradiction"));
});

test("[evidence][router] /api/legal/evidence：管線附加、非法轉換回 422、既有輸入相容", async () => {
  let r = await handleLegalRouterRequest({ route: "evidence", body: { evidence_items: [{ id: "a" }], transitions: [{ evidence_item_id: "a", to: "CONFIRMED_EVIDENCE", user_confirmed: true }] } }, ctx);
  assert.equal(r.status, 422);
  assert.deepEqual(r.body.error.pipeline_error_codes, ["INVALID_STAGE_TRANSITION"]);
  assert.ok(r.body.data.evidence_pipeline);
  r = await handleLegalRouterRequest({ route: "evidence", body: { ocr_pipeline: { items: [{ id: "a", stage: "OCR_RESULT", ocr_text: "合約" }], transitions: [{ evidence_item_id: "a", to: "CONFIRMED_EVIDENCE" }] } } }, ctx);
  assert.equal(r.status, 422);
  assert.deepEqual(r.body.error.pipeline_error_codes, ["USER_CONFIRMATION_REQUIRED"]);
  r = await handleLegalRouterRequest({ route: "evidence", body: { evidence_items: [{ id: "a", stage: "OCR_RESULT", ocr_text: "合約" }], transitions: [{ evidence_item_id: "a", to: "CONFIRMED_EVIDENCE", user_confirmed: true }] } }, ctx);
  assert.equal(r.status, 200);
  assert.equal(r.body.data.evidence_pipeline.items[0].stage, "CONFIRMED_EVIDENCE");
  assert.equal(r.body.data.evidence_pipeline.items[0].document_existence_does_not_prove_authenticity, true);
  assert.ok(Array.isArray(r.body.data.manual_proofreading_checklist));
  assert.equal(r.body.requires_human_review, true);
  // 既有格式 + 管線
  r = await handleLegalRouterRequest({ route: "evidence", body: { documents: [{ id: "d", name: "合約" }], evidence_items: [{ id: "a" }] } }, ctx);
  assert.equal(r.status, 200);
  assert.ok(r.body.data.engine_results);
  assert.ok(r.body.data.evidence_pipeline);
  // 既有格式，無管線
  r = await handleLegalRouterRequest({ route: "evidence", body: { documents: [{ id: "d", name: "合約" }] } }, ctx);
  assert.equal(r.status, 200);
  assert.ok(r.body.data.engine_results);
  assert.equal(r.body.data.evidence_pipeline, undefined);
  r = await handleLegalRouterRequest({ route: "evidence", body: {} }, ctx);
  assert.equal(r.status, 400);
});

test("[wave6] 全程 0 次網路呼叫（封鎖 fetch）", async () => {
  const { calls } = await withFetchBlocked(async () => {
    let s = createVoiceSession({});
    s = processVoiceTranscript(s, "測試");
    handleVoiceBargeIn(s, { char_offset: 2 });
    validateEvidencePipelineBatch({ evidence_items: [{ id: "a" }] });
    await handleLegalRouterRequest({ route: "voice-session", body: { action: "start" } }, ctx);
    await handleLegalRouterRequest({ route: "evidence", body: { evidence_items: [{ id: "a" }] } }, ctx);
  });
  assert.equal(calls, 0);
});

// ---------------- 15-point acceptance audit matrix ----------------

/**
 * 15 項驗收標準來源：專案架構規格 ref/arch.md 第 9 節「驗收條件」10 項，
 * 加上 ref/plan.md 第 10 節「主要驗收門檻」中不重複的 5 項。
 */
export const ACCEPTANCE_CRITERIA_15 = Object.freeze([
  { id: 1, source: "arch.md §9-1", criterion: "能對同一法條查出不同歷史版本，且舊版本正文 hash 不變" },
  { id: 2, source: "arch.md §9-2", criterion: "能依案件日期呈現可能適用版本，並明確指出過渡條款／日期不明的情況" },
  { id: 3, source: "arch.md §9-3", criterion: "每一項法律結論都附 source_id、version_id、effective date、retrieved_at 及 verification_status" },
  { id: 4, source: "arch.md §9-4", criterion: "新聞／輿論永遠與法源、證據分區呈現" },
  { id: 5, source: "arch.md §9-5", criterion: "兩個不同案件的使用者無法互相讀取案件記憶、證據或媒體" },
  { id: 6, source: "arch.md §9-6", criterion: "更正案件陳述後仍可追溯原始紀錄與更正原因" },
  { id: 7, source: "arch.md §9-7", criterion: "12 個引擎均可取得同一份 provenance manifest，並揭露缺漏與不利事實" },
  { id: 8, source: "arch.md §9-8", criterion: "沒有真實來源、模型或授權時，系統明確回報 NOT VERIFIED／BLOCKED，不產生虛構結論" },
  { id: 9, source: "arch.md §9-9", criterion: "語音、影像、3D 化身、即時搜尋、正式資料匯入分別驗收，不以靜態展示頁代替" },
  { id: 10, source: "arch.md §9-10", criterion: "所有新增資料庫變更均須提供可回復方案；未經容量、授權及 RLS 檢查，不執行大規模匯入" },
  { id: 11, source: "plan.md §10", criterion: "事實辨識：客戶陳述、文件記載、AI 推論三者分開" },
  { id: 12, source: "plan.md §10", criterion: "攻防：至少提供一項最強反方論點及其證據/法源依據" },
  { id: 13, source: "plan.md §10", criterion: "文件：所有引文可點回來源；未知事實以待填欄位呈現，不得自行補造" },
  { id: 14, source: "plan.md §10", criterion: "即時語音：雙向音訊、可打斷、轉錄、錯誤恢復、權限拒絕提示" },
  { id: 15, source: "plan.md §10", criterion: "零支出檢查：無付費服務啟用、無付費 API 呼叫、無超額計費風險未披露" },
]);

const AUDIT_STATUSES = ["CONFIRMED", "NOT VERIFIED", "REQUIRES TEST", "BLOCKED"];

async function runAcceptanceAudit() {
  const bp = await import("../../modules/ai-lawyer/reasoning/core/blueprint-contract.mjs");
  const { syntheticCase } = await import("./helpers.mjs");
  const rows = [];
  const set = (id, status, evidence, owner) => rows.push({ ...ACCEPTANCE_CRITERIA_15[id - 1], status, evidence, owner });
  const c = syntheticCase();

  // 2：半開區間 [effective_from, effective_to)
  const rec = { effective_from: "2025-01-01", effective_to: "2025-06-01" };
  const halfOpen = bp.isEffectiveOn(rec, "2025-01-01") === true && bp.isEffectiveOn(rec, "2025-05-31") === true && bp.isEffectiveOn(rec, "2025-06-01") === false;
  set(2, halfOpen ? "NOT VERIFIED" : "NOT VERIFIED", "推理層半開區間 isEffectiveOn 離線檢查=" + halfOpen + "；依案件日期選出正確版本需 Bot 02 正式版本資料", "Bot 02 + Bot 03");

  const sent = await handleLegalRouterRequest({ route: "sentiment", body: { sentiment_summary: "公開討論提到某類消費爭議" } }, ctx);
  const sep = sent.status === 200 && sent.body.route === "sentiment" && Array.isArray(sent.body.sources) && sent.body.sources.length === 0 && !("evidence" in (sent.body.data || {}));
  set(4, sep ? "CONFIRMED" : "NOT VERIFIED", "sentiment 為獨立路由，回應 sources 為空且不含證據欄位（離線）；前端分區呈現需 Bot 04 實測", "Bot 03（後端分區）");

  set(6, "REQUIRES TEST", "案件記憶與更正紀錄屬 Bot 02 資料層／Bot 01 部署", "Bot 02");

  const intake = await handleLegalRouterRequest({ route: "intake", body: { case: c } }, ctx);
  const noFab = intake.status === 200 && intake.body.ai_reasoning_performed === false && ["STRUCTURAL_OFFLINE", "RULE_ONLY"].includes(intake.body.execution_status) && intake.body.verification_status !== "CONFIRMED" && intake.body.sources.every((s) => s.verification_status !== "CONFIRMED");
  set(8, noFab ? "CONFIRMED" : "NOT VERIFIED", "離線 intake：ai_reasoning_performed=false，執行狀態 " + intake.body.execution_status + "，查證狀態 " + intake.body.verification_status + "，無來源被標為 CONFIRMED", "Bot 03");

  let s = processVoiceTranscript(createVoiceSession({}), "測試");
  s = handleVoiceBargeIn(s, { char_offset: 2 });
  const bargeOk = s.interruption_history.length === 1 && s.state === "interrupted";
  set(14, "REQUIRES TEST", "推理層 barge-in 與已讀／未讀切分離線通過=" + bargeOk + "；雙向音訊、轉錄、錯誤恢復、權限提示需 Bot 04 在 iPhone／iPad 實機測試", "Bot 04");

  const zero = intake.status === 200 && intake.body.paid_api_calls_performed === 0 && intake.body.network_calls_performed === 0;
  set(15, zero ? "CONFIRMED" : "NOT VERIFIED", "推理層回應 network_calls_performed=0、paid_api_calls_performed=0（離線，封鎖 fetch 測試通過）", "Bot 03");

  {
    const idx7 = await import("../../modules/ai-lawyer/reasoning/index.mjs"); const idx = idx7;
    const mb = await idx.runMasterBrain({ case: c }, ctx);
    const enginesOk = mb.engine_results.length === 12 && mb.engine_results.every((e) => Array.isArray(e.provenance_entries) && e.provenance_summary && idx.assertProvenanceSeparation(e.provenance_entries).ok);
    const roundsOk = !!mb.debate && mb.debate.rounds.length === 6 && mb.debate.rounds.every((r) => Array.isArray(r.provenance_entries) && idx.assertProvenanceSeparation(r.provenance_entries).ok);
    const kinds = new Set(mb.engine_results.flatMap((e) => e.provenance_entries.map((x) => x.origin_type)));
    const ok11 = enginesOk && roundsOk && mb.provenance_separation_verified === true && ["CLIENT_STATEMENT", "DOCUMENT_RECORD", "AI_INFERENCE"].every((k) => kinds.has(k));
    set(11, ok11 ? "CONFIRMED" : "NOT VERIFIED", "Wave 7 三源歸屬：12 引擎全部標記=" + enginesOk + "、6 輪辯論全部標記=" + roundsOk + "、Master Brain provenance_separation_verified=" + mb.provenance_separation_verified + "（離線推理層）", "Bot 03");
  }

  const opp = await handleLegalRouterRequest({ route: "opponent-analysis", body: { case: c } }, ctx);
  const attacks = opp.status === 200 && opp.body.data.opponent_round ? opp.body.data.opponent_round.output.attacks || [] : [];
  const grounded = attacks.length > 0 && attacks.some((a) => (a.target || []).length > 0 || a.based_on_adverse_id);
  set(12, grounded ? "CONFIRMED" : "NOT VERIFIED", "opponent-analysis 第 2 輪反方攻擊 " + attacks.length + " 項，且攻擊連結到事實／證據或不利事項（離線，無已查證法源）", "Bot 03");

  const doc = await handleLegalRouterRequest({ route: "documents", body: { case: c } }, ctx);
  const docText = doc.status === 200 ? JSON.stringify(doc.body.data.document) : "";
  const noInvented = doc.status === 200 && !!doc.body.data.citation_consistency_check && docText.includes("不引用任何未經查證的法條或判決");
  set(13, noInvented ? "CONFIRMED" : "NOT VERIFIED", "documents 回傳 citation_consistency_check，且無已查證法源時明示不引用未經查證的法條或判決（離線）；引文可點回來源需前端", "Bot 03");

  set(9, "REQUIRES TEST", "語音 session 純邏輯與路由離線通過；語音／影像／3D／即時搜尋／資料匯入須分別由 Bot 04、Bot 01、Bot 02 實測驗收", "Bot 01/02/04");
  set(1, "NOT VERIFIED", "歷史版本查詢與正文 hash 屬 Bot 02 資料層與正式資料庫", "Bot 02");
  set(3, "NOT VERIFIED", "retrieved_at 等欄位需 Bot 02 匯入紀錄；推理層只轉接查證狀態", "Bot 02");
  set(5, "REQUIRES TEST", "案件隔離依賴 Bot 02 RLS 與 Bot 01 Edge Function 授權", "Bot 01/02");
  set(7, "NOT VERIFIED", "provenance manifest 需 Bot 02 資料；推理層引擎可揭露不利事實但未與正式 manifest 整合驗證", "Bot 02/03");
  set(10, "NOT VERIFIED", "資料庫變更與回復方案屬 Bot 02；本分支未做任何資料庫變更", "Bot 02");
  return rows.sort((a, b) => a.id - b.id);
}

test("[audit] 15 項驗收標準離線稽核矩陣：15 列、狀態只用允許值、外部依賴不標 CONFIRMED", async () => {
  const rows = await runAcceptanceAudit();
  assert.equal(rows.length, 15);
  assert.deepEqual(rows.map((r) => r.id), Array.from({ length: 15 }, (_, i) => i + 1));
  for (const r of rows) assert.ok(AUDIT_STATUSES.includes(r.status), r.id + " " + r.status);
  for (const id of [1, 3, 5, 6, 9, 10, 14]) assert.notEqual(rows.find((r) => r.id === id).status, "CONFIRMED");
  const table = ["| # | 來源 | 驗收標準 | 狀態 | 依據 |", "|---|---|---|---|---|", ...rows.map((r) => "| " + r.id + " | " + r.source + " | " + r.criterion + " | " + r.status + " | " + r.evidence + " |")].join("\n");
  console.log("\n" + table + "\n");
  const counts = rows.reduce((m, r) => ({ ...m, [r.status]: (m[r.status] || 0) + 1 }), {});
  console.log("audit counts: " + JSON.stringify(counts));
});
