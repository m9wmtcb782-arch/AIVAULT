/** Wave 14：費用校準與 8 類臺灣高頻實務案件黃金 E2E。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAiLawyerReasoningRuntime, estimateMediationFee, estimateCompulsoryExecutionFee, estimateTwCourtFees, FEE_STATUTORY_BASIS,
} from "../../modules/ai-lawyer/reasoning/index.mjs";

const NOTICE = "實際金額以司法院最新公告及法院裁定為準";

test("[fees] 第 77-20 條調解費每個邊界", () => {
  const cases = [[99999, 0], [100000, 1000], [999999, 1000], [1000000, 2000], [4999999, 2000], [5000000, 3000], [9999999, 3000], [10000000, 5000]];
  for (const [amt, fee] of cases) {
    const r = estimateMediationFee({ claim_amount_twd: amt });
    assert.equal(r.estimated_fee_twd, fee, String(amt));
    assert.equal(r.statutory_basis, "《民事訴訟法》第 77-20 條");
  }
  const custom = estimateMediationFee({ claim_amount_twd: 300000 }, { fee_schedule: { mediation: [{ up_to: 500000, fee: 1234 }, { up_to: null, fee: 9 }] } });
  assert.equal(custom.estimated_fee_twd, 1234);
});

test("[fees] 第 28-2 條強制執行費與非 TW 封鎖", () => {
  assert.equal(estimateCompulsoryExecutionFee({ claim_amount_twd: 4999 }).estimated_fee_twd, 0);
  assert.equal(estimateCompulsoryExecutionFee({ claim_amount_twd: 5000 }).estimated_fee_twd, 35); // Wave 19：第 28-2 條「每百元收七角」，原 40（千分之八）
  assert.equal(estimateCompulsoryExecutionFee({ execution_amount_twd: 1000000 }).estimated_fee_twd, 7000); // Wave 19：原 8000（千分之八）
  const nm = estimateCompulsoryExecutionFee({ non_monetary_execution: true });
  assert.ok(nm.non_monetary_execution_note);
  assert.equal(estimateCompulsoryExecutionFee({ claim_amount_twd: 1000000, jurisdiction: "US" }).tw_fee_calculation_blocked, true);
  assert.equal(estimateCompulsoryExecutionFee({}).estimated_fee_twd, null);
  const jp = estimateTwCourtFees({ claim_amount_twd: 100000, jurisdiction: "JP" });
  assert.equal(jp.tw_fee_calculation_blocked, true);
  assert.equal(jp.procedures.compulsory_execution.estimated_fee_twd, null);
});

test("[fees] 6 種程序都附法條出處、加徵註記與必要標示", () => {
  const all = estimateTwCourtFees({ claim_amount_twd: 300000 });
  const expected = {
    civil_first_instance: "第 77-13 條", civil_second_third_instance: "第 77-16 條", payment_order: "第 77-19 條",
    provisional_attachment: "第 77-19 條", mediation: "第 77-20 條", compulsory_execution: "第 28-2 條",
  };
  assert.deepEqual(Object.keys(all.procedures).sort(), Object.keys(expected).sort());
  for (const [k, art] of Object.entries(expected)) {
    const p = all.procedures[k];
    assert.ok(p.statutory_basis.includes(art), k);
    assert.equal(p.statutory_basis, FEE_STATUTORY_BASIS[k]);
    assert.ok(p.judicial_yuan_surcharge_note.includes("第 77-27 條"), k);
    assert.equal(p.execution_status, "RULE_ONLY");
    assert.equal(p.verification_status, "REQUIRES REVIEW");
    assert.equal(p.statute_text_pending_bot02, true);
    assert.equal(p.reference_only_notice, NOTICE);
  }
  assert.equal(all.procedures.provisional_attachment.security_deposit_twd, null);
});

const GOLDEN = [
  { id: "labor", name: "勞資（資遣費／加班費）", summary: "員工遭資遣，公司未給付資遣費與加班費（合成）", taxonomy: "labor_severance_overtime", doc: "民事起訴狀", amount: 180000 },
  { id: "lease", name: "租賃（押金返還／修繕責任）", summary: "租期屆滿房東不返還押金，並主張修繕費用（合成）", taxonomy: "lease_deposit_repair", doc: "存證信函", amount: 40000 },
  { id: "loan", name: "借貸債務（借款返還／本票）", summary: "借款人未返還借款，並簽有本票（合成）", taxonomy: "loan_promissory_note", doc: "民事起訴狀", amount: 300000 },
  { id: "traffic", name: "車禍侵權（過失傷害／民事損害賠償）", summary: "車禍造成受傷，請求民事損害賠償（合成）", taxonomy: "traffic_accident_tort", doc: "民事起訴狀", amount: 600000 },
  { id: "family", name: "婚姻家庭（離婚／未成年子女監護／扶養費）", summary: "請求離婚、未成年子女監護及扶養費（合成）", taxonomy: "divorce_custody_support", doc: "民事起訴狀", amount: 0 },
  { id: "consumer", name: "消保網購（網購瑕疵退貨解約）", summary: "網購商品有瑕疵，要求退貨解約（合成）", taxonomy: "consumer_dispute", doc: "存證信函", amount: 15000 },
  { id: "commercial", name: "商事契約（商事供貨違約金／貨款爭議）", summary: "供貨契約遲延交貨，涉及違約金與貨款爭議（合成）", taxonomy: "commercial_contract_breach", doc: "律師函", amount: 2500000 },
  { id: "criminal", name: "刑事告訴／防禦（詐欺人頭帳戶或妨害名譽／恐嚇）", summary: "帳戶被列為警示帳戶，遭指涉詐欺；另有妨害名譽與恐嚇訊息（合成）", taxonomy: "fraud_mule_account", doc: "答辯狀", amount: 0 },
];

const WIN_RATE_RE = /(勝訴率|勝訴機率|win[_ ]?rate|win[_ ]?probability)["'\s:：]*\d/i;
const CASE_NO_RE = /\d{2,3}\s*年度\s*[\u4e00-\u9fff]{1,4}\s*字\s*第\s*\d+\s*號/;

test("[golden] 8 類案件完整離線流程", async () => {
  const orig = globalThis.fetch; let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("blocked"); };
  try {
    const rt = createAiLawyerReasoningRuntime();
    for (const g of GOLDEN) {
      const caseInput = {
        case_id: "golden-" + g.id, jurisdiction: "TW", case_summary: "【合成】" + g.summary,
        facts: [{ id: "f1", statement: g.summary }, { id: "f2", statement: "對方否認部分事實（合成）", disputed: true }],
        claims: [{ id: "c1", statement: "請求依法處理（合成）" }],
        evidence: [{ id: "e1", description: "相關文件（合成）" }],
        claim_amount_twd: g.amount,
      };
      // intake
      const s = rt.intake.createSession({ case_summary: caseInput.case_summary, jurisdiction: "TW" });
      assert.ok(s, g.id);
      // master brain
      const { result, audit_snapshot } = await rt.runMasterBrainWithAudit({ case: caseInput }, { now: "2026-12-19T00:00:00.000Z", auditOptions: { generatedAt: "2026-12-19T00:00:00.000Z" } });
      assert.equal(result.engine_results.length, 12, g.id);
      assert.ok(result.debate && (result.debate.rounds ?? []).length === 6, g.id + " debate");
      assert.equal(result.issue_taxonomy_match?.best_match?.case_type_id, g.taxonomy, g.id + " taxonomy " + JSON.stringify(result.issue_taxonomy_match?.best_match));
      // fees + timeline
      const fees = rt.estimateTwCourtFees({ claim_amount_twd: g.amount, jurisdiction: "TW" });
      assert.equal(fees.tw_fee_calculation_blocked, false);
      assert.equal(fees.procedures.compulsory_execution.statutory_basis, "《強制執行法》第 28-2 條");
      const tl = rt.analyzeTimelineConsistency({ jurisdiction: "TW", as_of_date: "2026-12-19", events: [{ event_id: "t1", date: "2026-01-01", description: g.summary, origin_type: "CLIENT_STATEMENT" }] });
      assert.ok(tl);
      // documents
      const docRes = await rt.handleRoute({ method: "POST", path: "/api/legal/documents", body: { ...caseInput, requested_document_type: g.doc } });
      assert.equal(docRes.status, 200, g.id);
      const ex = rt.exportDocument(docRes.body.data);
      for (const k of ["markdown", "plain_text", "print_structure"]) assert.ok(ex[k], g.id + " " + k);
      // snapshot
      const v = rt.verifyAuditSnapshot(audit_snapshot);
      assert.equal(v.valid ?? v.verified ?? v.ok, true, g.id);
      if ("valid" in v) assert.equal(v.valid, true);
      // quality
      const q = rt.evaluateQuality(result, { auditSnapshot: audit_snapshot });
      const qs = JSON.stringify(q);
      for (let i = 1; i <= 8; i++) assert.ok(qs.includes("QM-0" + i), g.id + " QM-0" + i);
      assert.equal(q.de_identified, true, g.id);
      assert.equal(q.contains_case_secrets, false, g.id);

      const all = JSON.stringify({ result, audit_snapshot, fees, tl, ex, q });
      assert.ok(!WIN_RATE_RE.test(all), g.id + " win rate");
      assert.ok(!CASE_NO_RE.test(all), g.id + " case number");
      assert.equal(result.requires_human_review, true, g.id);
      assert.ok(String(result.not_licensed_attorney_disclaimer).includes("並非由持牌律師"), g.id);
      assert.ok(ex.markdown.includes(ex.print_structure.header_disclaimer), g.id);
    }
  } finally { globalThis.fetch = orig; }
  assert.equal(calls, 0);
});
