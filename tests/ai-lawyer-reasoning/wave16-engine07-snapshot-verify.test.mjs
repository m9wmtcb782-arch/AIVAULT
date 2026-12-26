/** Wave 16：引擎 07 與六輪第 2／4 輪接線對造書狀分析；法條原文 SHA-256 快照核驗。全部為結構測試用合成資料。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAiLawyerReasoningRuntime, runMasterBrain, analyzeOpponentBrief,
  computeStatuteTextSha256, verifyStatuteSnapshotRecord, verifyStatuteSnapshotBundle, verifyStatuteSnapshot,
  resolveFeeProcedureStatuteVerification, FEE_PROCEDURE_STATUTE_ARTICLES, BOT02_WAVE10_AUDITED_COMMIT,
  estimateTwCourtFees, estimateCivilFirstInstanceFee, estimateCivilAppealFee, estimatePaymentOrderFee,
  estimateProvisionalAttachmentFee, estimateMediationFee, estimateCompulsoryExecutionFee,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { runSixRoundDebate } from "../../modules/ai-lawyer/reasoning/orchestrator/six-round-debate.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

async function blocked(fn) { const o = globalThis.fetch; let n = 0; globalThis.fetch = () => { n++; throw new Error("blocked"); }; try { const r = await fn(); return { r, n }; } finally { globalThis.fetch = o; } }

const briefText = "答辯狀：被告否認原告主張押金未返還。原告於2025年3月1日始交還房屋。依民法第179條及最高法院113年度台上字第999號判決，原告請求無理由。";
const ours = { timeline: [{ event_id: "t1", date: "2025-01-15", description: "交還房屋（合成）" }] };
const strip = (o) => JSON.parse(JSON.stringify(o));

test("[engine07] 有對造書狀時納入對造主張、未查證引用與衝突；沒有時輸出不變", async () => {
  const { r, n } = await blocked(async () => {
    const e07 = ENGINES["07-opponent-advocacy"];
    const base = await e07.run(syntheticCase(ours), ctx());
    const byText = await e07.run(syntheticCase({ ...ours, opponent_brief_text: briefText }), ctx());
    const byObj = await e07.run(syntheticCase({ ...ours, opponent_brief: { brief_type: "answer", brief_text: briefText } }), ctx());
    return { base, byText, byObj };
  });
  assert.equal(n, 0);
  const { base, byText, byObj } = r;
  assert.equal(base.error, undefined);
  for (const k of ["opponent_brief_analysis", "opponent_brief_claims", "unverified_opponent_citations", "opponent_brief_conflicts"]) assert.equal(k in base.output, false, k);
  for (const out of [byText, byObj]) {
    assert.equal(out.error, undefined);
    assert.ok(out.output.opponent_brief_analysis);
    assert.ok(out.output.opponent_brief_claims.length >= 2);
    assert.ok(out.output.unverified_opponent_citations.some((c) => c.citation === "民法第179條"));
    assert.ok(out.output.unverified_opponent_citations.every((c) => c.verification_status === "NOT VERIFIED"));
    assert.ok(out.output.opponent_brief_conflicts.some((c) => c.kind === "date_not_in_our_timeline"));
    const rest = { ...out.output };
    for (const k of ["opponent_brief_analysis", "opponent_brief_claims", "unverified_opponent_citations", "opponent_brief_conflicts"]) delete rest[k];
    assert.deepEqual(strip(rest), strip(base.output));
  }
  assert.deepEqual(strip(base.adverse_facts), strip(byText.adverse_facts));
});

test("[debate] 第 2 輪壓力測試與第 4 輪證據覆核引用對造書狀；沒有書狀時第 2／4 輪不變", async () => {
  const { r, n } = await blocked(async () => {
    const d0 = await runSixRoundDebate(syntheticCase(ours), ctx());
    const d1 = await runSixRoundDebate(syntheticCase({ ...ours, opponent_brief_text: briefText }), ctx());
    const m0 = await runMasterBrain(syntheticCase(ours), ctx());
    const m0b = await runMasterBrain(syntheticCase(ours), ctx());
    const m1 = await runMasterBrain(syntheticCase({ ...ours, opponent_brief: { brief_type: "answer", brief_text: briefText } }), ctx());
    return { d0, d1, m0, m0b, m1 };
  });
  assert.equal(n, 0);
  const { d0, d1, m0, m0b, m1 } = r;
  for (const d of [d0, m0.debate]) for (const round of d.rounds) {
    assert.equal("opponent_brief_stress_test" in round, false);
    assert.equal("opponent_brief_evidence_recheck" in round, false);
  }
  assert.deepEqual(strip(m0.debate.rounds), strip(m0b.debate.rounds));
  for (const d of [d1, m1.debate]) {
    const r2 = d.rounds.find((x) => x.round === 2);
    const r4 = d.rounds.find((x) => x.round === 4);
    assert.ok(r2.opponent_brief_stress_test.opponent_claims.length >= 2);
    assert.ok(r2.opponent_brief_stress_test.unverified_opponent_citations.length >= 2);
    assert.ok(r2.opponent_brief_stress_test.conflicts_with_our_case.length >= 1);
    assert.equal(r2.opponent_brief_stress_test.verification_status, "REQUIRES REVIEW");
    assert.ok(r4.opponent_brief_evidence_recheck.unverified_opponent_citations.every((c) => c.flag === "EVIDENCE_VERIFICATION_REQUIRED"));
    assert.ok(r4.opponent_brief_evidence_recheck.conflicts_with_our_case.every((c) => c.flag === "REBUTTAL_EVIDENCE_RECHECK_REQUIRED"));
    assert.equal(r4.opponent_brief_evidence_recheck.source_round, 2);
    for (const x of d.rounds.filter((y) => y.round !== 2 && y.round !== 4)) {
      assert.equal("opponent_brief_stress_test" in x, false);
      assert.equal("opponent_brief_evidence_recheck" in x, false);
    }
    // 沒有書狀的輪次內容與原本一致（第 1、3、5、6 輪）。
    const ref = d === d1 ? d0 : m0.debate;
    for (const no of [1, 3, 5, 6]) assert.deepEqual(strip(d.rounds.find((y) => y.round === no).output), strip(ref.rounds.find((y) => y.round === no).output));
  }
  assert.equal(m1.ok, true);
  assert.ok(!/勝訴率\s*[:：]?\s*\d/.test(JSON.stringify(m1)));
});

// ---- 合成法條快照（文字為測試用合成字串，不是真實條文）----
function rec(pcode, article, text, extra = {}) {
  return { pcode, article_no: article, text, content_sha256: computeStatuteTextSha256(text), source_url: "https://example.invalid/law?pcode=" + pcode, ...extra };
}
function syntheticSnapshot() {
  return { statutes: [
    rec("B0010001", "77-13", "合成條文 77-13"),
    rec("B0010001", "第 77-16 條", "合成條文 77-16"),
    rec("B0010001", "77-19", "合成條文 77-19"),
    rec("B0010001", "77-20", "合成條文 77-20"),
    rec("B0010004", "28-2", "合成條文 28-2"),
  ] };
}
const PROCS = Object.keys(FEE_PROCEDURE_STATUTE_ARTICLES);
const PER_PROC = {
  civil_first_instance: estimateCivilFirstInstanceFee,
  civil_second_third_instance: estimateCivilAppealFee,
  payment_order: estimatePaymentOrderFee,
  provisional_attachment: estimateProvisionalAttachmentFee,
  mediation: estimateMediationFee,
  compulsory_execution: estimateCompulsoryExecutionFee,
};

test("[snapshot] 有效 SHA-256 使 6 種程序 statute_text_pending_bot02 轉為 false 並附核驗出處", () => {
  assert.equal(BOT02_WAVE10_AUDITED_COMMIT, "31506f6b");
  assert.deepEqual(PROCS, ["civil_first_instance", "civil_second_third_instance", "payment_order", "provisional_attachment", "mediation", "compulsory_execution"]);
  const snap = syntheticSnapshot();
  const bundle = verifyStatuteSnapshotBundle(snap);
  assert.equal(bundle.all_valid, true);
  assert.equal(bundle.verified_count, 5);
  for (const wrapper of [snap, snap.statutes, { records: snap.statutes }, { items: snap.statutes }, { articles: snap.statutes }]) {
    const all = estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: wrapper });
    for (const p of PROCS) {
      const r = all.procedures[p];
      assert.equal(r.statute_text_pending_bot02, false, p);
      assert.equal(r.verified_statute_source.verified_by_sha256, true, p);
      assert.equal(r.verified_statute_source.article_no, FEE_PROCEDURE_STATUTE_ARTICLES[p].articles[0]);
      assert.equal(r.verified_statute_source.pcode, FEE_PROCEDURE_STATUTE_ARTICLES[p].pcode);
      assert.match(r.verified_statute_source.content_sha256, /^[a-f0-9]{64}$/);
      assert.equal(r.execution_status, "RULE_ONLY");
      assert.equal(r.verification_status, "REQUIRES REVIEW");
      assert.equal(r.reference_only_notice, "實際金額以司法院最新公告及法院裁定為準");
      const single = PER_PROC[p]({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: wrapper });
      assert.equal(single.statute_text_pending_bot02, false, "single " + p);
    }
    assert.equal(all.statute_text_pending_bot02, false);
  }
  // 大寫雜湊也接受（不分大小寫）。
  const upper = { statutes: snap.statutes.map((s) => ({ ...s, content_sha256: s.content_sha256.toUpperCase() })) };
  assert.equal(verifyStatuteSnapshotBundle(upper).all_valid, true);
  // 未提供快照：輸出與原本完全相同。
  const plain = estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" });
  for (const p of PROCS) {
    assert.equal(plain.procedures[p].statute_text_pending_bot02, true);
    assert.equal("statute_snapshot_verified" in plain.procedures[p], false);
  }
  assert.equal("statute_snapshot_verified" in plain, false);
});

test("[snapshot] 竄改、缺快照、缺 source_url、部分快照、pcode 不符皆不默默通過", () => {
  const snap = syntheticSnapshot();
  const checkAllPending = (snapshot, reason) => {
    const all = estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: snapshot });
    for (const p of PROCS) {
      const r = all.procedures[p];
      assert.equal(r.statute_text_pending_bot02, true, p + " " + reason);
      assert.equal(r.verification_status, "REQUIRES REVIEW", p);
      assert.ok(r.verification_failure_reason, p);
      assert.equal(r.verified_statute_source, null, p);
    }
    if (reason) assert.equal(all.procedures.civil_first_instance.verification_failure_reason, reason);
    assert.equal(all.statute_text_pending_bot02, true);
  };
  const tamperedText = structuredClone(snap);
  tamperedText.statutes[0].text += "。";
  assert.equal(verifyStatuteSnapshotRecord(tamperedText.statutes[0]).reason, "SHA256_MISMATCH");
  const tt = estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: tamperedText });
  assert.equal(tt.procedures.civil_first_instance.statute_text_pending_bot02, true);
  assert.equal(tt.procedures.civil_first_instance.verification_failure_reason, "SHA256_MISMATCH");
  assert.equal(tt.procedures.civil_first_instance.verification_status, "REQUIRES REVIEW");
  assert.equal(tt.procedures.civil_first_instance.verified_statute_source, null);
  assert.equal(tt.procedures.mediation.statute_text_pending_bot02, false);
  assert.equal(tt.statute_text_pending_bot02, true);
  const tamperedHash = structuredClone(snap);
  tamperedHash.statutes[3].content_sha256 = tamperedHash.statutes[3].content_sha256.replace(/^./, (c) => (c === "a" ? "b" : "a"));
  assert.equal(resolveFeeProcedureStatuteVerification("mediation", tamperedHash).verification_failure_reason, "SHA256_MISMATCH");
  checkAllPending({ statutes: [] }, "EMPTY_SNAPSHOT");
  checkAllPending({ foo: 1 }, "UNRECOGNIZED_SNAPSHOT_FORMAT");
  assert.equal(resolveFeeProcedureStatuteVerification("mediation", undefined).verification_failure_reason, "NO_SNAPSHOT");
  const noUrl = structuredClone(snap);
  delete noUrl.statutes[2].source_url;
  assert.equal(resolveFeeProcedureStatuteVerification("payment_order", noUrl).verification_failure_reason, "MISSING_REQUIRED_FIELDS");
  assert.equal(resolveFeeProcedureStatuteVerification("provisional_attachment", noUrl).statute_text_pending_bot02, true);
  assert.equal(resolveFeeProcedureStatuteVerification("civil_first_instance", noUrl).statute_text_pending_bot02, false);
  const partial = { statutes: snap.statutes.filter((s) => s.pcode !== "B0010004") };
  const pr = estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: partial });
  assert.equal(pr.procedures.compulsory_execution.statute_text_pending_bot02, true);
  assert.equal(pr.procedures.compulsory_execution.verification_failure_reason, "ARTICLE_NOT_IN_SNAPSHOT");
  assert.equal(pr.procedures.mediation.statute_text_pending_bot02, false);
  assert.equal(pr.statute_text_pending_bot02, true);
  const wrongPcode = { statutes: snap.statutes.map((s) => (s.article_no === "77-20" ? { ...s, pcode: "B0010004" } : s)) };
  assert.equal(resolveFeeProcedureStatuteVerification("mediation", wrongPcode).verification_failure_reason, "PCODE_MISMATCH");
  const badUrl = structuredClone(snap);
  badUrl.statutes[1].source_url = "not a url";
  assert.equal(verifyStatuteSnapshotRecord(badUrl.statutes[1]).reason, "INVALID_SOURCE_URL");
  // 單筆紀錄。
  assert.equal(verifyStatuteSnapshot(snap.statutes[0]).valid, true);
});

test("[runtime] verifyStatuteSnapshot 與 estimateTwCourtFees 接受快照，fetch 封鎖 0 次", async () => {
  const { r, n } = await blocked(async () => {
    const rt = createAiLawyerReasoningRuntime({});
    const snap = syntheticSnapshot();
    return {
      ok: rt.verifyStatuteSnapshot(snap),
      bad: rt.verifyStatuteSnapshot({ statutes: [{ ...snap.statutes[0], text: "改過" }] }),
      fees: rt.estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }, { verified_statute_snapshot: snap }),
      plain: rt.estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "TW" }),
      us: rt.estimateTwCourtFees({ claim_amount_twd: 300000, jurisdiction: "US" }, { verified_statute_snapshot: snap }),
    };
  });
  assert.equal(n, 0);
  assert.equal(r.ok.all_valid, true);
  assert.equal(r.bad.rejected_records[0].reason, "SHA256_MISMATCH");
  for (const p of PROCS) assert.equal(r.fees.procedures[p].statute_text_pending_bot02, false, p);
  for (const p of PROCS) assert.equal(r.plain.procedures[p].statute_text_pending_bot02, true, p);
  assert.equal(r.us.tw_fee_calculation_blocked, true);
  assert.equal(analyzeOpponentBrief({ brief_text: briefText }).execution_status, "RULE_ONLY");
});
