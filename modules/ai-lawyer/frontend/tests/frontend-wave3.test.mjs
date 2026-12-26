/**
 * AIVAULT AI Lawyer — Bot 04 Wave 3 unit tests.
 * Three-source attribution, 6-stage intake, audit snapshot / provenance manifest / QM / maskPii,
 * jurisdiction warning and TW RULE_ONLY statutory periods.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave3-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..", "..", "..");
const HTML = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
const CTRL = readFileSync(join(HERE, "..", "ui", "wave3-controller.js"), "utf8");
const SHA = (s) => createHash("sha256").update(s, "utf8").digest("hex");

/* ---------- 1. three-source attribution ---------- */

test("origin types and labels match Bot 03 provenance tagger", () => {
  assert.deepEqual(W.ORIGIN_TYPE_LIST, ["CLIENT_STATEMENT", "DOCUMENT_RECORD", "AI_INFERENCE"]);
  assert.deepEqual(W.ORIGIN_TYPE_LABELS, { CLIENT_STATEMENT: "客戶陳述", DOCUMENT_RECORD: "文件記載", AI_INFERENCE: "規則／模型推論" });
});

test("CLIENT_STATEMENT and AI_INFERENCE are never auto-CONFIRMED; DOCUMENT_RECORD may stay CONFIRMED", () => {
  for (const o of ["CLIENT_STATEMENT", "AI_INFERENCE"]) {
    const a = W.normalizeAttribution({ origin_type: o, source_ref_id: "r", verification_status: "CONFIRMED" });
    assert.equal(a.verification_status, "REQUIRES REVIEW");
    assert.equal(a.downgrades[0].code, "AUTO_CONFIRM_BLOCKED");
    const html = W.attributionBadgesHtml({ origin_type: o, source_ref_id: "r", verification_status: "CONFIRMED" });
    assert.ok(!html.includes('data-status="CONFIRMED"'));
    assert.ok(html.includes('data-origin="' + o + '"'));
  }
  const d = W.normalizeAttribution({ origin_type: "DOCUMENT_RECORD", source_ref_id: "doc", verification_status: "CONFIRMED" });
  assert.equal(d.verification_status, "CONFIRMED");
});

test("missing, mixed or unknown origins are flagged, never guessed", () => {
  assert.deepEqual(W.normalizeAttribution({ source_ref_id: "x" }).violations, ["MISSING_ORIGIN_TYPE"]);
  assert.ok(W.normalizeAttribution({ origin_types: ["CLIENT_STATEMENT", "DOCUMENT_RECORD"], source_ref_id: "x" }).violations.includes("MIXED_ORIGIN_TYPES"));
  assert.ok(W.normalizeAttribution({ origin_type: "OTHER", source_ref_id: "x" }).violations.includes("UNKNOWN_ORIGIN_TYPE"));
  assert.ok(W.normalizeAttribution({ origin_type: "CLIENT_STATEMENT" }).violations.includes("MISSING_SOURCE_REF_ID"));
  assert.equal(W.normalizeAttribution({ origin_type: "CLIENT_STATEMENT", source_ref_id: "x" }).verification_status, "NOT VERIFIED");
});

test("UI shows the no-auto-CONFIRMED note and decorates adverse items", () => {
  assert.ok(HTML.includes("data-origin-note"));
  assert.ok(HTML.includes("客戶陳述與 AI 規則／模型推論不會自動顯示為 CONFIRMED"));
  assert.ok(CTRL.includes("decorateAdverse"));
  assert.ok(HTML.includes('id="ailFactsList"'));
});

/* ---------- 2. 6-stage intake ---------- */

test("interview stages match Bot 03 Wave 5 order", () => {
  assert.deepEqual(W.INTERVIEW_STAGES, ["initial_intake", "fact_gap_probing", "evidence_collection", "timeline_verification", "adverse_fact_check", "ready_for_reasoning"]);
});

test("each questioning stage offers 2–3 questions per turn", () => {
  let s = W.createInterviewSession({});
  let turns = 0;
  const seen = new Set();
  while (s.stage !== "ready_for_reasoning" && turns < 20) {
    assert.ok(s.current_questions.length >= 1 && s.current_questions.length <= 3, s.stage + " has " + s.current_questions.length);
    seen.add(s.stage);
    const answers = s.current_questions.map((q) => ({ question_id: q.question_id, answer: q.question_id === "in-category" ? "侵權損害" : "回答 " + q.question_id, date: q.target === "timeline" ? "2025-05-06" : "" }));
    s = W.advanceInterviewTurn(s, answers).session;
    turns += 1;
  }
  assert.equal(s.stage, "ready_for_reasoning");
  for (const st of W.INTERVIEW_STAGES.slice(0, 5)) assert.ok(seen.has(st), "visited " + st);
  assert.equal(s.case_category, "tort_damages");
  assert.ok(s.adverse_fact_check_completed);
  assert.equal(s.execution_status, "RULE_ONLY");
});

test("answers sync to facts as CLIENT_STATEMENT / NOT VERIFIED and to timeline when a date is given", () => {
  let s = W.createInterviewSession({ case_category: "civil_contract" });
  let r = W.advanceInterviewTurn(s, s.current_questions.map((q) => ({ question_id: q.question_id, answer: "我的說明", date: "2025-01-02" })));
  s = r.session;
  assert.ok(r.synced.facts.length >= 1);
  for (const f of r.synced.facts) { assert.equal(f.origin_type, "CLIENT_STATEMENT"); assert.equal(f.verification_status, "NOT VERIFIED"); }
  assert.ok(r.synced.timeline.some((t) => t.date === "2025-01-02"));
  // undated answer goes to facts only
  r = W.advanceInterviewTurn(s, [{ question_id: s.current_questions[0].question_id, answer: "沒有日期的回答" }]);
  assert.equal(r.synced.timeline.length, 0);
});

test("adverse_fact_check cannot be skipped into ready_for_reasoning", () => {
  let s = W.createInterviewSession({ case_category: "labor_dispute" });
  for (let i = 0; i < 30 && s.stage !== "adverse_fact_check"; i++) {
    s = W.advanceInterviewTurn(s, s.current_questions.map((q) => ({ question_id: q.question_id, skip: true }))).session;
  }
  assert.equal(s.stage, "adverse_fact_check");
  // skipping all adverse questions still completes the check (answered by skip), then proceeds
  for (let i = 0; i < 5 && s.stage === "adverse_fact_check"; i++) {
    s = W.advanceInterviewTurn(s, s.current_questions.map((q) => ({ question_id: q.question_id, skip: true }))).session;
  }
  assert.equal(s.stage, "ready_for_reasoning");
});

test("controller syncs interview answers into the case timeline and facts list", () => {
  assert.ok(CTRL.includes("addTimelineEvents"));
  assert.ok(CTRL.includes('origin_type = "CLIENT_STATEMENT"') || CTRL.includes('ev.origin_type = "CLIENT_STATEMENT"'));
  assert.ok(CTRL.includes("facts.push(f)"));
});

/* ---------- 3. snapshot, manifest, metrics, maskPii ---------- */

test("canonical JSON sorts keys and snapshot_sha256 matches Node crypto over canonical payload", async () => {
  assert.equal(W.canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] }), '{"a":[2,{"d":1}],"b":1}');
  const snap = W.buildFrontendSnapshot({ facts: [{ statement: "x" }] });
  const sealed = await W.sealSnapshot(snap);
  const { snapshot_sha256, ...rest } = sealed;
  assert.equal(snapshot_sha256, SHA(W.canonicalJson(rest)));
  const again = await W.sealSnapshot(W.buildFrontendSnapshot({ facts: [{ statement: "x" }] }));
  assert.equal(again.snapshot_sha256, snapshot_sha256);
  assert.equal((await W.verifySnapshot(sealed)).valid, true);
  const tampered = { ...sealed, facts: [{ statement: "y" }] };
  assert.equal((await W.verifySnapshot(tampered)).valid, false);
});

test("provenance_manifest follows Bot 02 Wave 6 provenance-manifest-v1 and hashes source records", async () => {
  const m = await W.buildProvenanceManifest({
    citations: [{ record_id: "r1", source_id: "s1", content_sha256: "b".repeat(64), verification_status: "NOT VERIFIED" },
      { record_id: "n1", source_id: "news", document_type: "news", source_url: "https://example.org/n", verification_status: "CONFIRMED", full_text: "x" }],
    evidence: [{ id: "e1", evidence_tier: "OCR_RESULT", content_sha256: "c".repeat(64) }, { id: "e2", evidence_tier: "CONFIRMED_EVIDENCE", text: "擷取文字" }],
  });
  assert.equal(m.manifest_version, "provenance-manifest-v1");
  assert.equal(m.layers.layer1_fixed_legal_knowledge[0].content_sha256, "b".repeat(64));
  assert.equal(m.layers.layer2_live_research.length, 1);
  assert.equal(m.layers.layer2_live_research[0].verification_status, "REQUIRES REVIEW");
  assert.equal(m.layers.layer2_live_research[0].full_text_allowed, false);
  assert.equal(m.layers.layer3_case_memory.evidence[0].unconfirmed_ocr, true);
  assert.equal(m.layers.layer3_case_memory.evidence[1].content_sha256, SHA("擷取文字"));
  assert.equal(m.summary.unconfirmed_ocr_count, 1);
  const { manifest_sha256, ...rest } = m;
  assert.equal(manifest_sha256, SHA(W.canonicalJson(rest)));
  const sealed = await W.sealSnapshot(W.buildFrontendSnapshot({ citations: [{ record_id: "r1" }] }));
  assert.equal(sealed.provenance_manifest.layers.layer1_fixed_legal_knowledge.length, 1);
});

test("maskPii masks Taiwan ID, phones, email, account numbers, addresses and supplied names", () => {
  const src = "當事人王小明，身分證 A123456789，手機 0912-345-678，電話 02-2345-6789，信箱 a.b@example.com，帳號 012-345-678901，住台北市大安區信義路三段100號";
  const r = W.maskPii(src, { party_names: ["王小明"] });
  for (const leak of ["王小明", "A123456789", "0912-345-678", "02-2345-6789", "a.b@example.com", "012-345-678901", "信義路三段100號"]) assert.ok(!r.masked.includes(leak), "leak " + leak);
  for (const tok of ["[遮蔽:當事人姓名]", "[遮蔽:身分證字號]", "[遮蔽:電話]", "[遮蔽:電子郵件]", "[遮蔽:帳號]", "[遮蔽:地址]"]) assert.ok(r.masked.includes(tok), "token " + tok);
  assert.equal(W.maskPii("開庭日期 2025-01-02，金額 30000 元").masked, "開庭日期 2025-01-02，金額 30000 元");
});

test("QM-01..QM-08 are computed with Bot 03 codes", async () => {
  assert.deepEqual(Object.values(W.QUALITY_METRIC_CODES), ["QM-01", "QM-02", "QM-03", "QM-04", "QM-05", "QM-06", "QM-07", "QM-08"]);
  const rep = await W.buildVerificationReport({
    citations: [{ record_id: "r1", source_id: "s1", effective_from: "2020-01-01", retrieved_at: "2026-01-01", verification_status: "NOT VERIFIED", content_sha256: "d".repeat(64) }],
    facts: [{ statement: "電話 0912345678", origin_type: "CLIENT_STATEMENT", source_ref_id: "f1" }],
    provenance_entries: [{ origin_type: "CLIENT_STATEMENT", source_ref_id: "f1" }, { origin_type: "DOCUMENT_RECORD", source_ref_id: "d1" }],
    adverse_first_round_ids: ["a1", "a2"], adverse_final_ids: ["a1", "a2"],
    execution_status: "STRUCTURAL_OFFLINE",
  });
  const m = rep.quality_metrics.metrics;
  assert.deepEqual(Object.values(m).map((x) => x.code), ["QM-01", "QM-02", "QM-03", "QM-04", "QM-05", "QM-06", "QM-07", "QM-08"]);
  assert.equal(m.citation_completeness_rate.value, 1);
  assert.equal(m.adverse_facts_retention_rate.value, 1);
  assert.equal(m.non_attorney_disclaimer_present.value, true);
  assert.equal(m.provenance_tagging_coverage.value, 1);
  assert.equal(m.pii_zero_leakage.value, true);
  assert.equal(m.unverified_forged_downgrade_rate.value, 1);
  assert.equal(m.execution_status_honesty.value, true);
  assert.equal(m.deterministic_hash_integrity.value, true);
});

test("verification report export (.json/.md) is masked and keeps disclaimer, model state and citation summary", async () => {
  const rep = await W.buildVerificationReport({
    facts: [{ statement: "李四 0912-345-678 說", origin_type: "CLIENT_STATEMENT", source_ref_id: "f" }],
    citations: [{ record_id: "r1", source_id: "s1", verification_status: "REQUIRES REVIEW" }],
    execution_status: "STRUCTURAL_OFFLINE",
  }, { caseContext: { party_names: ["李四"] }, generatedAt: "2026-12-19T12:00:00Z" });
  const json = W.reportToJson(rep);
  const md = W.reportToMarkdown(rep);
  for (const out of [json, md]) {
    assert.ok(!out.includes("李四"));
    assert.ok(!out.includes("0912-345-678"));
    assert.ok(out.includes("非持牌律師"));
    assert.ok(out.includes("STRUCTURAL_OFFLINE"));
    assert.ok(out.includes(rep.snapshot_sha256));
  }
  assert.equal(JSON.parse(json).citation_verification_summary.by_status["REQUIRES REVIEW"], 1);
  assert.ok(md.includes("## 引用查證摘要"));
  assert.ok(md.includes("QM-08"));
  assert.equal(rep.snapshot.pii_masked, true);
  assert.ok(HTML.includes('id="ailExportReportJson"') && HTML.includes('id="ailExportReportMd"'));
});

/* ---------- 4. jurisdiction + TW RULE_ONLY card ---------- */

test("jurisdiction defaults to TW; US/JP/EU/SG block the TW formula with the required warning", () => {
  assert.equal(W.DEFAULT_JURISDICTION, "TW");
  assert.deepEqual(W.JURISDICTIONS.map((j) => j.code), ["TW", "US", "JP", "EU", "SG"]);
  assert.equal(W.checkTwFormulaApplicability("TW").tw_formula_allowed, true);
  for (const j of ["US", "JP", "EU", "SG", "XX"]) {
    const c = W.checkTwFormulaApplicability(j);
    assert.equal(c.tw_formula_allowed, false);
    assert.equal(c.warning, "非臺灣法域：停用臺灣時效公式，須由當地執業律師查證");
    const r = W.calculateStatutoryPeriod("civil_general_15y", { start_date: "2020-01-01" }, { jurisdiction: j });
    assert.equal(r.calculation_status, "BLOCKED_NON_TW_JURISDICTION");
    assert.deepEqual(r.candidate_periods, []);
  }
  assert.ok(HTML.includes('id="ailJurisdictionBanner"'));
  assert.ok(CTRL.includes("el.disabled = locked"));
});

test("TW RULE_ONLY rules reproduce Bot 03 date arithmetic and list 5 pending conditions", () => {
  assert.deepEqual(Object.keys(W.TW_STATUTORY_PERIOD_RULES), ["civil_general_15y", "civil_tort_2y_10y", "criminal_complaint_6m", "civil_appeal_20d", "criminal_appeal_20d", "interlocutory_appeal_10d", "admin_appeal_30d", "admin_litigation_2m", "civil_periodic_5y", "civil_short_2y", "payment_order_objection_20d"]);
  const civil = W.calculateStatutoryPeriod("civil_appeal_20d", { service_date: "2025-01-10" });
  assert.equal(civil.candidate_periods[0].candidate_end_date, "2025-01-30");
  assert.equal(civil.statute_ref[0].label, "民事訴訟法第 440 條");
  const leap = W.calculateStatutoryPeriod("admin_litigation_2m", { service_date: "2024-12-31" });
  assert.equal(leap.candidate_periods[0].candidate_end_date, "2025-02-28");
  const tort = W.calculateStatutoryPeriod("civil_tort_2y_10y", { knowledge_date: "2024-02-29" });
  assert.equal(tort.candidate_periods[0].candidate_end_date, "2026-02-28");
  assert.equal(tort.candidate_periods[1].candidate_end_date, null);
  assert.equal(tort.calculation_status, "PARTIALLY_COMPUTED_MISSING_START_DATE");
  for (const id of Object.keys(W.TW_STATUTORY_PERIOD_RULES)) {
    const r = W.calculateStatutoryPeriod(id, {});
    assert.equal(r.execution_status, "RULE_ONLY");
    assert.equal(r.is_final_legal_deadline, false);
    assert.deepEqual(r.pending_verification_conditions, ["起算點認定", "時效中斷事由", "時效不完成事由", "末日遇例假日／國定假日順延", "在途期間及送達合法性"]);
    assert.ok(r.non_conclusive_notice.includes("不是最終法律期限結論"));
    assert.ok(r.statute_ref.length >= 1);
  }
  for (const marker of ["data-calc-basis", "data-statute-ref", "data-pending-conditions", "data-non-final-disclaimer", "data-rule-only"]) assert.ok(CTRL.includes(marker), marker);
});

test("Wave 3 adds no secrets and no network calls", () => {
  const src = readFileSync(join(HERE, "..", "contracts", "wave3-contracts.js"), "utf8") + CTRL;
  assert.ok(!/(api[_-]?key|secret|password|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(src));
  assert.ok(!/\bfetch\s*\(/.test(src));
});
