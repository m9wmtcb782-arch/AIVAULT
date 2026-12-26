/** Wave 19：第 28-2 條執行費校準，與 8 大黃金案型的瀏覽器離線組合／Node 核心一致性。全部為合成測試資料。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBrowserOfflineRuleEngine, BROWSER_OFFLINE_BUNDLE_META } from "../../modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs";
import * as nodeFees from "../../modules/ai-lawyer/reasoning/rules/tw-court-fee-estimator.mjs";
import * as nodePeriods from "../../modules/ai-lawyer/reasoning/rules/tw-statutory-periods.mjs";
import { matchIssueTaxonomy } from "../../modules/ai-lawyer/reasoning/rules/tw-issue-taxonomy.mjs";
import { reviewContractRedFlags } from "../../modules/ai-lawyer/reasoning/analysis/contract-redflag-reviewer.mjs";
import { analyzeOpponentBrief } from "../../modules/ai-lawyer/reasoning/analysis/opponent-brief-analyzer.mjs";
import { analyzeTimelineConsistency } from "../../modules/ai-lawyer/reasoning/analysis/timeline-consistency.mjs";
import { runHearingDrill } from "../../modules/ai-lawyer/reasoning/simulation/hearing-drill-controller.mjs";
import { exportLegalDocument } from "../../modules/ai-lawyer/reasoning/templates/document-export-formatter.mjs";
import { getLegalDisclaimers } from "../../modules/ai-lawyer/reasoning/i18n/legal-disclaimers.mjs";
import { TW_DOCUMENT_TEMPLATE_IDS } from "../../modules/ai-lawyer/reasoning/templates/tw-legal-documents.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const reasoningDir = path.resolve(here, "../../modules/ai-lawyer/reasoning");
const J = (x) => JSON.stringify(x);

const GOLDEN = [
  { id: "labor", summary: "員工遭資遣，公司未給付資遣費與加班費（合成）", taxonomy: "labor_severance_overtime", doc: "民事起訴狀", amount: 180000, rule: "civil_general_15y" },
  { id: "lease", summary: "租期屆滿房東不返還押金，並主張修繕費用（合成）", taxonomy: "lease_deposit_repair", doc: "存證信函", amount: 40000, rule: "civil_general_15y" },
  { id: "loan", summary: "借款人未返還借款，並簽有本票（合成）", taxonomy: "loan_promissory_note", doc: "民事起訴狀", amount: 300000, rule: "civil_general_15y" },
  { id: "traffic", summary: "車禍造成受傷，請求民事損害賠償（合成）", taxonomy: "traffic_accident_tort", doc: "民事起訴狀", amount: 600000, rule: "civil_tort_2y_10y" },
  { id: "family", summary: "請求離婚、未成年子女監護及扶養費（合成）", taxonomy: "divorce_custody_support", doc: "民事起訴狀", amount: 0, rule: "civil_general_15y" },
  { id: "consumer", summary: "網購商品有瑕疵，要求退貨解約（合成）", taxonomy: "consumer_dispute", doc: "存證信函", amount: 15000, rule: "civil_general_15y" },
  { id: "commercial", summary: "供貨契約遲延交貨，涉及違約金與貨款爭議（合成）", taxonomy: "commercial_contract_breach", doc: "律師函", amount: 2500000, rule: "civil_general_15y" },
  { id: "criminal", summary: "帳戶被列為警示帳戶，遭指涉詐欺；另有妨害名譽與恐嚇訊息（合成）", taxonomy: "fraud_mule_account", doc: "答辯狀", amount: 0, rule: "criminal_complaint_6m" },
];
const WIN_RATE_RE = /(勝訴率|勝訴機率|win[_ ]?rate|win[_ ]?probability)["'\s:：]*\d/i;
const CASE_NO_RE = /\d{2,3}\s*年度\s*[\u4e00-\u9fff]{1,4}\s*字\s*第\s*\d+\s*號/;
const EXEC_AMOUNTS = [4999, 5000, 5001, 5050, 5100, 100001, 1000000];

test("[28-2] 執行費依 31506f6b 逐字：未滿 5,000 免徵；每百元收七角；畸零不滿百元以百元計算；Node 與瀏覽器一致", () => {
  const e = createBrowserOfflineRuleEngine();
  const expected = { 4999: 0, 5000: 35, 5001: 35.7, 5050: 35.7, 5100: 35.7, 100001: 700.7, 1000000: 7000 };
  for (const a of EXEC_AMOUNTS) {
    const n = nodeFees.estimateCompulsoryExecutionFee({ execution_amount_twd: a });
    const b = e.estimateCourtFee({ execution_amount_twd: a }).procedures.compulsory_execution;
    assert.equal(n.estimated_fee_twd, expected[a], String(a));
    assert.equal(J(n), J(b), "parity " + a);
    assert.equal(n.rounding_basis.statutory_basis, "《強制執行法》第 28-2 條");
    assert.ok(n.rounding_basis.verbatim_rule.includes("每百元收七角，其畸零之數不滿百元者，以百元計算"));
    assert.equal(n.rounding_basis.rounding_unit_twd, 100);
    assert.equal(n.rounding_basis.fee_per_100_twd, 0.7);
    if (a >= 5000) {
      assert.equal(n.rounding_basis.units_of_100, Math.ceil(a / 100));
      assert.equal(n.rounding_basis.rounded_basis_amount_twd, Math.ceil(a / 100) * 100);
    } else assert.equal(n.exempt, true);
    assert.equal(n.execution_status, "RULE_ONLY");
    assert.equal(n.verification_status, "REQUIRES REVIEW");
  }
  assert.equal(nodeFees.estimateCompulsoryExecutionFee({ non_monetary_execution: true }).estimated_fee_twd, 3000);
  assert.equal(nodeFees.DEFAULT_TW_FEE_SCHEDULE.compulsory_execution.rate, undefined);
});

test("[77-13] 民事裁判費畸零不滿萬元以萬元計算，上訴沿用；附 rounding_basis", () => {
  const e = createBrowserOfflineRuleEngine();
  const expected = { 100000: 1000, 100001: 1100, 100050: 1100, 105000: 1100, 110000: 1100, 1000001: 10090, 1500000: 14500 };
  for (const [a, fee] of Object.entries(expected)) {
    const n = nodeFees.estimateCivilFirstInstanceFee({ claim_amount_twd: Number(a) });
    assert.equal(n.estimated_fee_twd, fee, a);
    assert.equal(n.rounding_basis.rounding_unit_twd, 10000);
    assert.equal(J(n), J(e.estimateCourtFee({ claim_amount_twd: Number(a) }).procedures.civil_first_instance));
  }
  const ap = nodeFees.estimateCivilAppealFee({ claim_amount_twd: 100001 });
  assert.equal(ap.estimated_fee_twd, 1650);
  assert.ok(ap.rounding_basis.appeal_rule.includes("77-16"));
});

function graphNodeImports(start) {
  const seen = new Set(); const stack = [start]; const bad = [];
  while (stack.length) {
    const f = stack.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = fs.readFileSync(f, "utf8");
    const re = /(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
    let m;
    while ((m = re.exec(src))) {
      const s = m[1] || m[2];
      if (s.startsWith("./" ) || s.startsWith("../")) stack.push(path.resolve(path.dirname(f), s));
      else bad.push(f + " -> " + s);
    }
  }
  return { files: seen.size, bad };
}

test("[golden] 8 大案型：瀏覽器離線組合與 Node 核心 8 項能力完全一致，且符合護欄", async () => {
  const orig = globalThis.fetch; let calls = 0;
  globalThis.fetch = () => { calls++; throw new Error("blocked"); };
  try {
    const e = createBrowserOfflineRuleEngine();
    const g0 = graphNodeImports(path.join(reasoningDir, "browser-safe/offline-rule-bundle.mjs"));
    assert.deepEqual(g0.bad, []);
    assert.equal(BROWSER_OFFLINE_BUNDLE_META.node_builtin_imports, 0);
    for (const g of GOLDEN) {
      const caseInput = {
        case_id: "golden-" + g.id, jurisdiction: "TW", case_summary: "【合成】" + g.summary,
        facts: [{ id: "f1", statement: g.summary, date: "2025-03-01" }, { id: "f2", statement: "對方否認部分事實（合成）", disputed: true, date: "2025-01-01" }],
        claims: [{ id: "c1", statement: "請求依法處理（合成）" }],
        evidence: [{ id: "e1", description: "相關文件（合成）" }],
        claim_amount_twd: g.amount,
      };
      const outputs = [];
      const tax = e.classifyIssueTaxonomy(g.summary);
      assert.equal(J(tax), J(matchIssueTaxonomy(g.summary)), g.id + " taxonomy");
      assert.equal(tax.best_match?.case_type_id, g.taxonomy, g.id);
      outputs.push(tax);
      const contractText = g.summary + "。契約約定違約金為合約總額三倍，乙方拋棄一切抗辯權，甲方得隨時片面終止。（合成）";
      const cr = e.reviewContractRedFlags(contractText);
      assert.equal(J(cr), J(reviewContractRedFlags(contractText)), g.id + " contract");
      outputs.push(cr);
      const briefInput = { brief_type: "answer", brief_text: "答辯狀：相對人否認聲請人主張。" + g.summary + "相對人於2025年2月1日已履行。依民法第179條，聲請人之請求無理由。（合成）", our_facts: caseInput.facts };
      const ob = e.analyzeOpponentBrief(briefInput);
      assert.equal(J(ob), J(analyzeOpponentBrief(briefInput)), g.id + " brief");
      assert.ok(ob.unverified_opponent_citations.every((c) => c.verification_status !== "CONFIRMED"), g.id);
      outputs.push(ob);
      const dates = { start_date: "2025-01-10", knowledge_date: "2025-02-01", act_date: "2025-01-15", service_date: "2026-01-05" };
      assert.equal(J(e.calculateStatutoryPeriod(g.rule, dates)), J(nodePeriods.calculateTwStatutoryPeriod(g.rule, dates)), g.id + " period");
      const reqs = nodePeriods.TW_STATUTORY_PERIOD_RULE_IDS.map((rule_id) => ({ rule_id, dates }));
      const prs = e.calculateStatutoryPeriods(reqs);
      assert.equal(J(prs), J(nodePeriods.calculateTwStatutoryPeriods(reqs)), g.id + " periods");
      outputs.push(prs);
      const tl = { jurisdiction: "TW", facts: caseInput.facts };
      assert.equal(J(e.checkTimelineConsistency(tl)), J(analyzeTimelineConsistency(tl)), g.id + " timeline");
      for (const amt of [g.amount, ...EXEC_AMOUNTS, 100001]) {
        const bf = e.estimateCourtFee({ claim_amount_twd: amt, execution_amount_twd: amt, jurisdiction: "TW" });
        const nf = nodeFees.estimateTwCourtFees({ claim_amount_twd: amt, execution_amount_twd: amt, jurisdiction: "TW" });
        assert.equal(J(bf), J(nf), g.id + " fees " + amt);
        assert.equal(Object.keys(bf.procedures).length, 6);
        assert.ok(bf.procedures.compulsory_execution.rounding_basis, g.id);
        assert.equal(bf.execution_status, "RULE_ONLY");
        outputs.push(bf);
      }
      const hd = e.generateHearingDrill(caseInput);
      assert.equal(J(hd), J(runHearingDrill(caseInput)), g.id + " drill");
      assert.equal(hd.roles_covered.length, 4);
      outputs.push(hd);
      for (const id of TW_DOCUMENT_TEMPLATE_IDS) {
        const d = e.renderLegalDocumentTemplate({ ...caseInput, requested_document_type: id });
        assert.equal(d.template_id, id, g.id);
        const bx = e.exportLegalDocument(d);
        assert.equal(J(bx), J(exportLegalDocument(d)), g.id + " export " + id);
        for (const k of ["markdown", "plain_text", "print_structure"]) assert.ok(bx[k], g.id + " " + id + " " + k);
        assert.ok(J(bx).includes("持牌律師"), g.id + " disclaimer");
        outputs.push(bx);
      }
      const own = e.renderLegalDocumentTemplate({ ...caseInput, requested_document_type: g.doc });
      assert.ok(own.template_id, g.id + " own doc");
      for (const j of ["TW", "US", "JP", "EU", "SG"]) {
        const bd = e.getLegalDisclaimers(j);
        assert.equal(J(bd), J(getLegalDisclaimers(j)), g.id + " " + j);
        assert.ok(bd.not_licensed_attorney_disclaimer);
      }
      const all = J(outputs);
      assert.equal(WIN_RATE_RE.test(all), false, g.id + " win rate");
      assert.equal(CASE_NO_RE.test(all), false, g.id + " case number");
      assert.ok(all.includes("RULE_ONLY"), g.id);
      assert.ok(all.includes("REQUIRES REVIEW"), g.id);
    }
    assert.equal(TW_DOCUMENT_TEMPLATE_IDS.length, 5);
  } finally {
    globalThis.fetch = orig;
  }
  assert.equal(calls, 0);
});
