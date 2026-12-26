/** AIVAULT AI Lawyer — Bot 04 Wave 6 unit tests. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as W from "../contracts/wave6-contracts.js";
import * as F from "../contracts/wave4-contracts.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const FE = join(HERE, "..");
const ROOT = join(FE, "..", "..", "..");
const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex");

const BRIEF = [
  "被告否認於2026年3月5日收到存證信函。",
  "原告依民法第184條及民法第184條請求新臺幣50萬元。",
  "另依民事訴訟法第277條，臺灣臺北地方法院113年度訴字第123號判決可參。",
  "此致 臺灣臺北地方法院",
].join("\n");
const CASE = {
  our_timeline: [{ id: "t1", date: "2026-03-06", title: "簽約" }],
  our_evidence: [{ id: "e1", description: "匯款 300,000 元，被告收到存證信函" }],
  our_facts: [{ id: "f1", statement: "被告收到存證信函" }],
};

test("opponent brief: pasted text is downgraded to CLIENT_STATEMENT with notice", () => {
  const r = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, brief_type: "answer", source: "pasted", confirmed_by_user: true, evidence_stage: "CONFIRMED_EVIDENCE" } });
  assert.equal(r.brief_origin_type, "CLIENT_STATEMENT");
  assert.equal(r.brief_type_label, "答辯狀");
  assert.ok(r.opponent_claims.length >= 3);
  assert.ok(r.opponent_claims.every((c) => c.origin_type === "CLIENT_STATEMENT" && c.verification_status === "NOT VERIFIED"));
  assert.ok(r.unconfirmed_downgrade_notice.includes("貼上"));
  assert.ok(!r.opponent_claims.some((c) => c.text.startsWith("此致")));
});

test("opponent brief: confirmed document import is DOCUMENT_RECORD; unconfirmed OCR downgraded", () => {
  const ok = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, brief_type: "complaint", source: "document", evidence_stage: "CONFIRMED_EVIDENCE", confirmed_by_user: true } });
  assert.equal(ok.brief_origin_type, "DOCUMENT_RECORD");
  assert.ok(ok.opponent_claims.every((c) => c.origin_type === "DOCUMENT_RECORD" && c.verification_status === "REQUIRES REVIEW"));
  assert.equal(ok.unconfirmed_downgrade_notice, undefined);
  for (const stage of ["DISPLAY_IMAGE", "OCR_RESULT"]) {
    const d = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, source: "document", evidence_stage: stage, confirmed_by_user: true } });
    assert.equal(d.brief_origin_type, "CLIENT_STATEMENT", stage);
    assert.ok(d.unconfirmed_downgrade_notice.includes(stage));
  }
});

test("opponent citations extracted, deduplicated and always NOT VERIFIED", () => {
  const r = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, source: "document", evidence_stage: "CONFIRMED_EVIDENCE", confirmed_by_user: true }, verified_citations: [{ citation: "民法第184條", verification_status: "CONFIRMED" }] });
  const cites = r.opponent_cited_authorities.map((a) => a.kind + ":" + a.citation);
  assert.ok(cites.includes("statute:民法第184條"));
  assert.ok(cites.includes("statute:民事訴訟法第277條"));
  assert.ok(cites.some((c) => c.startsWith("court_case_number:") && c.includes("113年度訴字第123號")));
  assert.equal(r.opponent_cited_authorities.filter((a) => a.citation === "民法第184條").length, 1);
  assert.ok(r.opponent_cited_authorities.every((a) => a.verification_status === "NOT VERIFIED"));
  assert.equal(r.opponent_cited_authorities.find((a) => a.kind === "statute").badge_tone, "red");
  assert.equal(r.opponent_cited_authorities.find((a) => a.kind === "court_case_number").badge_tone, "yellow");
  assert.equal(r.unverified_opponent_citations.length, r.opponent_cited_authorities.length);
});

test("conflicts against timeline and confirmed evidence, rebuttals and checklist tagged", () => {
  const r = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, source: "pasted" } });
  const kinds = r.conflicts_with_our_case.map((c) => c.kind);
  assert.ok(kinds.includes("date_not_in_our_timeline"));
  assert.ok(kinds.includes("amount_mismatch"));
  assert.ok(kinds.includes("factual_denial"));
  assert.equal(r.conflicts_with_our_case.find((c) => c.kind === "amount_mismatch").opponent_amount_twd, 500000);
  for (const a of r.rebuttal_angles) {
    assert.equal(a.execution_status, "RULE_ONLY");
    assert.equal(a.origin_type, "AI_INFERENCE");
    assert.equal(a.verification_status, "REQUIRES REVIEW");
  }
  for (const s of r.supplemental_evidence_checklist) {
    assert.equal(s.execution_status, "RULE_ONLY");
    assert.equal(s.origin_type, "AI_INFERENCE");
    assert.equal(s.verification_status, "REQUIRES REVIEW");
  }
  assert.deepEqual(r.supplemental_evidence_checklist.map((s) => s.item_id), ["sup-1", "sup-2", "sup-3", "sup-4"]);
  assert.equal(r.execution_status, "RULE_ONLY");
});

test("no-win-rate invariant", () => {
  const r = W.analyzeOpponentBrief({ ...CASE, opponent_brief: { brief_text: BRIEF, source: "pasted" } });
  assert.equal(r.no_win_rate_prediction, true);
  assert.equal(W.containsWinRate(r), false);
  assert.ok(!/\d+(\.\d+)?\s*%/.test(JSON.stringify(r)));
  assert.equal(W.containsWinRate({ win_rate: 70 }), true);
  assert.equal(W.containsWinRate("勝訴率：65"), true);
});

test("compulsory execution fee: <5000 exempt, >=5000 per 100 at 0.7 with ceil-to-100 (Bot 03 Wave 19)", () => {
  assert.equal(W.estimateCompulsoryExecutionFee(0).estimated_fee_twd, 0);
  assert.equal(W.estimateCompulsoryExecutionFee(4999).estimated_fee_twd, 0);
  assert.equal(W.estimateCompulsoryExecutionFee(4999).exempt, true);
  assert.equal(W.estimateCompulsoryExecutionFee(5000).estimated_fee_twd, 35);
  assert.equal(W.estimateCompulsoryExecutionFee(12345).estimated_fee_twd, 86.8);
  assert.equal(W.estimateCompulsoryExecutionFee("100,000").estimated_fee_twd, 700);
  assert.equal(W.estimateCompulsoryExecutionFee(null, { non_monetary_execution: true }).estimated_fee_twd, 3000);
  assert.equal(W.estimateCompulsoryExecutionFee("").estimated_fee_twd, null);
  assert.equal(F.calculateCourtFee("compulsory_execution", 4999).fee, 0);
  assert.equal(F.calculateCourtFee("compulsory_execution", 5000).fee, 35);
  assert.equal(F.calculateCourtFee("compulsory_execution", 0).fee, 0);
  assert.equal(F.calculateCourtFee("compulsory_execution_non_monetary", null).fee, 3000);
  assert.equal(F.calculateCourtFee("compulsory_execution", 10000, { jurisdiction: "US" }).locked, true);
  assert.ok(F.COURT_FEE_TYPES.some((t) => t.id === "compulsory_execution"));
});

test("fee statute provenance carries Bot 02 Wave 10 snapshot SHA-256 and NOT VERIFIED markers", () => {
  const expect = {
    civil_first_property: ["582a07f30e52f84035c35dab380863e759d03c9756cf01bbfb4738cdfd1acfc5"],
    appeal_property: ["fcbceafcf1414786f7b1c32f77a2d99fcdd54a7cc643a0ea2c6d34e4e023e258", "582a07f30e52f84035c35dab380863e759d03c9756cf01bbfb4738cdfd1acfc5"],
    payment_order: ["a1944440be216707b61a6943ea0a6a0b75cf26fa8518b0d0ba57d33b24aedcee"],
    provisional_attachment: ["a1944440be216707b61a6943ea0a6a0b75cf26fa8518b0d0ba57d33b24aedcee"],
    mediation_property: ["9f6a0ca8c1697576dea7c992fc8a403be14ca60b6690e83d5779339e7ddb27c0"],
    compulsory_execution: ["7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1"],
  };
  for (const [type, hashes] of Object.entries(expect)) {
    const p = W.feeStatuteProvenance(type);
    assert.deepEqual(p.articles.map((a) => a.content_sha256), hashes, type);
    assert.equal(p.execution_status, "RULE_ONLY");
    assert.equal(p.verification_marker, "NOT VERIFIED（待公報人工複核）");
    assert.equal(p.snapshot_sha256, "7b37cde265f481d535914adb54a81c96ef70b6135748cd2b1b925c828f6444b1");
  }
  assert.equal(W.feeStatuteProvenance("compulsory_execution").articles[0].citation, "強制執行法第 28-2 條");
  const np = W.feeStatuteProvenance("civil_first_non_property");
  assert.equal(np.in_snapshot, false);
  assert.ok(np.missing_note.includes("77-14"));
  for (const t of F.COURT_FEE_TYPES) assert.ok(t.id in W.FEE_TYPE_ARTICLE_KEYS, t.id);
});

test("embedded snapshot hashes match Bot 02 snapshot file when available locally", () => {
  let snap = null;
  try { snap = JSON.parse(readFileSync("/workspace/bot04-contracts/w6/snapshot.json", "utf8")); } catch (_) { snap = null; }
  if (!snap) return;
  for (const a of snap.articles) {
    assert.equal(W.FEE_STATUTES_SNAPSHOT.articles[a.article_key].content_sha256, a.content_sha256);
    assert.equal(sha(a.article_content), a.content_sha256, a.article_key);
  }
  assert.equal(snap.verification_status, "NOT VERIFIED");
});

test("9 issue categories including commercial_contract_breach with verbatim tree and checklist", () => {
  assert.equal(W.TW_ISSUE_TAXONOMY.length, 9);
  assert.equal(W.TW_ISSUE_TAXONOMY_IDS[8], "commercial_contract_breach");
  const c = W.getIssueTaxonomy("commercial_contract_breach");
  assert.equal(c.label, "商事契約／買賣承攬／合資違約");
  assert.deepEqual(c.issue_tree.map((i) => i.issue_id), ["cc-1", "cc-2", "cc-3", "cc-4", "cc-5", "cc-6", "cc-7"]);
  assert.equal(c.issue_tree[4].label, "違約金過高酌減檢核點");
  assert.deepEqual(c.required_evidence_checklist.map((e) => e.evidence_id), ["cc-e1", "cc-e2", "cc-e3", "cc-e4", "cc-e5"]);
  assert.equal(c.execution_status, "RULE_ONLY");
  const m = W.matchIssueTaxonomy("供應商遲延交貨，採購單約定違約金，驗收有瑕疵");
  assert.equal(m.best_match.case_type_id, "commercial_contract_breach");
  const html = readFileSync(join(ROOT, "ai-lawyer.html"), "utf8");
  for (const id of ["ailOpponentPanel", "ailOppText", "ailOppDoc", "ailIssueCategory", "ailIssueTree", "ailFeeProvenance"]) assert.ok(html.includes('id="' + id + '"'), id);
});

test("Wave 6 modules add no secrets and no network calls", () => {
  for (const f of ["contracts/wave6-contracts.js", "ui/wave6-controller.js"]) {
    const s = readFileSync(join(FE, f), "utf8");
    assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(s), f);
    assert.ok(!/(api[_-]?key|secret|token)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}/i.test(s), f);
  }
});
