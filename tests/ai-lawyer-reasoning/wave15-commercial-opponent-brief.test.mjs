/** Wave 15：第 9 類商事契約爭點分類與對造書狀反駁分析。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  listIssueTaxonomies, getIssueTaxonomy, matchIssueTaxonomy, TW_ISSUE_TAXONOMY, analyzeOpponentBrief, createAiLawyerReasoningRuntime, runMasterBrain,
} from "../../modules/ai-lawyer/reasoning/index.mjs";
import { ENGINES } from "../../modules/ai-lawyer/reasoning/engines/index.mjs";
import { syntheticCase, ctx } from "./helpers.mjs";

async function blocked(fn) { const o = globalThis.fetch; let n = 0; globalThis.fetch = () => { n++; throw new Error("blocked"); }; try { const r = await fn(); return { r, n }; } finally { globalThis.fetch = o; } }

test("[taxonomy] 第 9 類 commercial_contract_breach", () => {
  const l = listIssueTaxonomies();
  assert.equal(l.count, 9);
  const g = getIssueTaxonomy("commercial_contract_breach");
  assert.equal(g.ok, true);
  const tx = g.taxonomy;
  assert.equal(tx.domain, "civil");
  assert.equal(g.execution_status, "RULE_ONLY");
  assert.equal(g.verification_status, "REQUIRES REVIEW");
  assert.equal(g.statute_text_pending_bot02, true);
  assert.ok(tx.issue_tree.length >= 7);
  assert.ok(tx.required_evidence_checklist.length >= 5);
  assert.ok(tx.required_evidence_checklist.every((e) => e.document_existence_does_not_prove_authenticity === true));
  assert.ok(tx.common_opponent_defenses.length >= 6);
  assert.ok(tx.statute_lookup_topics.every((x) => x.statute_text_pending_bot02 === true));
  assert.ok(!/第\s*[一二三四五六七八九十百千\d]+\s*條/.test(JSON.stringify(TW_ISSUE_TAXONOMY)));
  for (const s of ["供貨契約遲延交貨，涉及違約金與貨款爭議", "採購單與供應商", "承攬人未完成驗收", "合資出資與結算", "買賣契約違約金過高"]) {
    assert.equal(matchIssueTaxonomy(s).best_match?.case_type_id, "commercial_contract_breach", s);
  }
  assert.equal(matchIssueTaxonomy("網購商品有瑕疵，要求退貨").best_match.case_type_id, "consumer_dispute");
  const jp = matchIssueTaxonomy("供貨契約違約金", { jurisdiction: "JP" });
  assert.equal(jp.tw_taxonomy_applicable, false);
  assert.equal(jp.taxonomy, null);
});

test("[taxonomy] Wave 14 的 8 類黃金案件都對應到爭點分類", async () => {
  const golden = [
    ["員工遭資遣，公司未給付資遣費與加班費（合成）", "labor_severance_overtime"],
    ["租期屆滿房東不返還押金，並主張修繕費用（合成）", "lease_deposit_repair"],
    ["借款人未返還借款，並簽有本票（合成）", "loan_promissory_note"],
    ["車禍造成受傷，請求民事損害賠償（合成）", "traffic_accident_tort"],
    ["請求離婚、未成年子女監護及扶養費（合成）", "divorce_custody_support"],
    ["網購商品有瑕疵，要求退貨解約（合成）", "consumer_dispute"],
    ["供貨契約遲延交貨，涉及違約金與貨款爭議（合成）", "commercial_contract_breach"],
    ["帳戶被列為警示帳戶，遭指涉詐欺；另有妨害名譽與恐嚇訊息（合成）", "fraud_mule_account"],
  ];
  for (const [summary, id] of golden) {
    const r = await runMasterBrain({ case: { case_id: "g", jurisdiction: "TW", case_summary: "【合成】" + summary, facts: [{ id: "f1", statement: summary }], claims: [{ id: "c1", statement: "請求依法處理（合成）" }] } }, ctx());
    assert.equal(r.issue_taxonomy_match?.best_match?.case_type_id, id, summary);
  }
});

const briefText = "被告否認曾於2026年3月1日收到貨物（合成）。原告請求貨款新臺幣50萬元並無理由。依民法第229條及最高法院113年度台上字第123號判決，被告不負遲延責任。";
const ours = {
  our_timeline: [{ event_id: "t1", date: "2026-02-20", description: "交貨（合成）" }],
  our_evidence: [{ id: "e1", description: "匯款紀錄 300,000 元（合成）" }],
  our_facts: [{ id: "f1", statement: "被告已收到貨物（合成）" }],
};

test("[brief] 起訴狀、答辯狀、存證信函：未查證引用、衝突、反駁角度、補證清單與防護", () => {
  for (const bt of ["complaint", "answer", "legal_notice"]) {
    const r = analyzeOpponentBrief({ brief_type: bt, brief_text: briefText, ...ours });
    assert.equal(r.brief_type, bt);
    assert.ok(r.opponent_claims.length >= 3);
    assert.ok(r.opponent_claims.every((c) => c.origin_type === "CLIENT_STATEMENT" && c.verification_status === "NOT VERIFIED" && c.unconfirmed_downgrade_notice));
    assert.equal(r.brief_confirmed, false);
    assert.ok(r.unconfirmed_downgrade_notice);
    const cites = r.opponent_cited_authorities;
    assert.ok(cites.some((c) => c.kind === "statute" && c.citation === "民法第229條"));
    assert.ok(cites.some((c) => c.kind === "court_case_number" && c.citation.includes("113年度台上字第123號")));
    assert.ok(cites.every((c) => c.verification_status === "NOT VERIFIED" && c.requires_bot02_or_official_verification === true));
    const kinds = new Set(r.conflicts_with_our_case.map((c) => c.kind));
    for (const k of ["date_not_in_our_timeline", "amount_mismatch", "factual_denial"]) assert.ok(kinds.has(k), bt + " " + k);
    assert.ok(r.conflicts_with_our_case.every((c) => c.origin_type === "AI_INFERENCE"));
    assert.ok(r.rebuttal_angles.length >= 3);
    assert.ok(r.rebuttal_angles.every((a) => a.origin_type === "AI_INFERENCE" && a.verification_status === "REQUIRES REVIEW"));
    assert.ok(r.supplemental_evidence_checklist.length >= 3);
    assert.ok(r.supplemental_evidence_checklist.every((s) => s.document_existence_does_not_prove_authenticity === true));
    assert.equal(r.execution_status, "RULE_ONLY");
    assert.equal(r.verification_status, "REQUIRES REVIEW");
    assert.equal(r.requires_human_review, true);
    assert.equal(r.no_win_rate_prediction, true);
    assert.equal(r.no_deterministic_ruling_prediction, true);
    assert.ok(r.not_licensed_attorney_disclaimer.includes("並非由持牌律師"));
    assert.equal(r.jurisdiction_disclaimer_bundle.jurisdiction, "TW");
    assert.ok(!/勝訴率\s*\d/.test(JSON.stringify(r)));
  }
  const us = analyzeOpponentBrief({ brief_text: briefText, jurisdiction: "US" });
  assert.equal(us.jurisdiction_disclaimer_bundle.jurisdiction, "US");
  const conf = analyzeOpponentBrief({ brief_type: "answer", brief_text: briefText, evidence_stage: "CONFIRMED_EVIDENCE", confirmed_by_user: true, verified_citations: [{ citation: "民法第229條", verification_status: "CONFIRMED" }, { citation: "113年度台上字第123號", verification_status: "NOT VERIFIED" }] });
  assert.equal(conf.brief_confirmed, true);
  assert.ok(conf.opponent_claims.every((c) => c.origin_type === "DOCUMENT_RECORD"));
  assert.equal(conf.opponent_cited_authorities.find((c) => c.citation === "民法第229條").verification_status, "CONFIRMED");
  assert.equal(conf.opponent_cited_authorities.find((c) => c.kind === "court_case_number").verification_status, "NOT VERIFIED");
});

test("[brief] 引擎 06 與 runtime.analyzeOpponentBrief 接線，fetch 封鎖", async () => {
  const { r, n } = await blocked(async () => {
    const e06 = ENGINES["06-proponent-advocacy"];
    const withBrief = await e06.run(syntheticCase({ opponent_brief: { brief_type: "answer", brief_text: briefText, ...ours } }), ctx());
    assert.ok(!withBrief.error);
    assert.ok(withBrief.output.opponent_brief_analysis);
    assert.ok(withBrief.output.unverified_opponent_citations.length >= 2);
    const textOnly = await e06.run(syntheticCase({ opponent_brief_text: briefText }), ctx());
    assert.ok(textOnly.output.opponent_brief_analysis.brief_present);
    const plain = await e06.run(syntheticCase(), ctx());
    assert.deepEqual(Object.keys(plain.output).sort(), ["arguments", "note", "weaknesses_acknowledged", "win_probability"]);
    const rt = createAiLawyerReasoningRuntime();
    assert.ok(Object.isFrozen(rt));
    const a = rt.analyzeOpponentBrief({ brief_type: "complaint", brief_text: briefText, ...ours });
    assert.equal(a.execution_status, "RULE_ONLY");
    assert.ok(a.conflicts_with_our_case.length > 0);
    return true;
  });
  assert.equal(r, true);
  assert.equal(n, 0);
});
