import { estimateTwCourtFees } from "../rules/tw-court-fee-estimator.mjs";
/** 10 和解、協商及解決方案引擎：比較和解、協商、調解、訴訟等方案；建議僅供人工決策參考。 */
import { defineEngine, debate, priorRound } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { mergeAdverseFacts } from "../core/guardrails.mjs";


const AMOUNT_TODO = "（待填：須由當事人提供或依已驗證資料確認，本引擎不推估金額）";

function suppliedAmount(v) {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

/**
 * Wave 4：協商情境結構。只建立結構與待填欄位；金額只在輸入明確提供時才引用，
 * 絕不產生勝訴率百分比或推估賠償金額。
 */
export function buildNegotiationScenarios(input, adverse, options) {
  const ns = input.negotiation_input && typeof input.negotiation_input === "object" ? input.negotiation_input : {};
  const goals = list(input.goals).map(txt).filter(Boolean);
  const anchors = ns.concession_anchors && typeof ns.concession_anchors === "object" ? ns.concession_anchors : {};
  const anchor = (key, label) => {
    const v = suppliedAmount(anchors[key]);
    return { anchor: key, label, value: v === null ? AMOUNT_TODO : v, value_source: v === null ? "NOT_SUPPLIED" : "INPUT_SUPPLIED", currency: v === null ? null : (txt(anchors.currency) || null) };
  };
  const high = adverse.filter((a) => a.severity === "high");
  const suppliedFinancial = ["opening", "target", "reservation"].some((k) => suppliedAmount(anchors[k]) !== null);
  const evidenceCount = list(input.evidence).length;
  return {
    target_option: {
      option_id: txt(ns.target_option_id) || "opt-settle",
      option: (options.find((o) => o.option_id === (txt(ns.target_option_id) || "opt-settle")) || {}).option || "和解",
      client_goals: goals.length ? goals : ["（未提供當事人目標，需向當事人確認）"],
      description: "以當事人目標為方向的協商方案；最終方案由當事人與專業人士決定。",
      verification_status: goals.length ? "REQUIRES REVIEW" : "NOT VERIFIED",
    },
    concession_range_structure: {
      anchors: [anchor("opening", "開價／起始立場"), anchor("target", "目標點"), anchor("reservation", "底線／保留點")],
      range_note: "僅提供讓步區間的結構錨點；未提供的金額一律留待填，不推估。",
      amount_basis_supplied: suppliedFinancial,
      verification_status: suppliedFinancial ? "REQUIRES REVIEW" : "NOT VERIFIED",
    },
    batna: {
      description: "若協商不成，當事人的最佳替代方案比較（不做勝敗預測）。",
      alternatives: [
        { alternative: "訴訟", pros: ["有強制力的判斷"], cons: ["時間與費用成本", "結果受證據與不利事實影響"], adverse_fact_ids: high.map((a) => a.adverse_id) },
        { alternative: "仲裁", pros: ["程序較有彈性", "可選任仲裁人"], cons: ["須有仲裁協議", "費用與救濟途徑須確認"], adverse_fact_ids: [] },
        { alternative: "調解", pros: ["第三方協助", "程序較彈性"], cons: ["須雙方同意", "結果不確定"], adverse_fact_ids: [] },
      ],
      adverse_facts_considered: adverse.map((a) => ({ adverse_id: a.adverse_id, description: a.description, severity: a.severity })),
      uncertainties: [
        "訴訟、仲裁或調解的結果無法預測",
        evidenceCount ? "現有證據 " + evidenceCount + " 項的真實性與證明力尚待查證" : "尚未提供證據",
        "程序期間、費用與執行可能性尚待確認",
      ],
      win_rate: null,
      verification_status: "REQUIRES REVIEW",
    },
    performance_security_clauses: [
      { clause: "分期給付加速條款", purpose: "一期未給付時，其餘未到期部分視為全部到期", requires_human_review: true },
      { clause: "強制執行公證", purpose: "就給付約定辦理得逕受強制執行之公證，可行性與程序須確認", requires_human_review: true },
      { clause: "連帶保證／擔保物", purpose: "由第三人保證或提供擔保物確保履行", requires_human_review: true },
      { clause: "違約金條款", purpose: "約定違約時的違約金；金額與酌減風險須人工確認", requires_human_review: true },
    ],
    procedural_risk_notices: [
      { risk: "訴訟期間", notice: "訴訟所需時間不確定，可能影響協商時程。" },
      { risk: "舉證風險", notice: "證據真實性、證明力與舉證責任分配尚未確認。" },
      { risk: "執行風險", notice: "取得名義後仍可能面臨對方無資力或執行困難。" },
      { risk: "時效風險", notice: "請求權時效或程序期間可能影響談判籌碼，須依引擎 09 與已驗證法源確認。" },
    ],
    fabricated_win_rate_prohibited: true,
    fabricated_amount_prohibited: true,
    verification_status: suppliedFinancial && evidenceCount ? "REQUIRES REVIEW" : "NOT VERIFIED",
  };
}

const engine = await defineEngine({
  engineId: "10-settlement-negotiation",
  name: "10 和解、協商及解決方案引擎",
  description: "比較和解、協商、調解、訴訟等解決方案的利弊與風險，並整理談判考量；不保證結果。",
  analyze(input, h) {
    const adverse = mergeAdverseFacts(h.extractedAdverse, list(debate(input).adverse_facts));
    const high = adverse.filter((a) => a.severity === "high").length;
    const r4 = priorRound(input, 4);
    const options = [
      { option_id: "opt-settle", option: "和解", pros: ["可控制結果", "節省時間與費用"], cons: ["需雙方合意", "可能須讓步"], risks_from_adverse: high },
      { option_id: "opt-negotiate", option: "協商", pros: ["成本較低", "保留關係"], cons: ["需對方同意"], risks_from_adverse: high },
      { option_id: "opt-mediate", option: "調解", pros: ["第三方協助", "程序較彈性"], cons: ["結果不確定"], risks_from_adverse: high },
      { option_id: "opt-litigate", option: "訴訟", pros: ["有強制力的判斷"], cons: ["時間與費用成本", "受不利事實與證據缺口影響"], risks_from_adverse: high },
    ];
    const considerations = [
      { item: "不利事項對談判籌碼的影響", detail: "高嚴重度不利事項 " + high + " 項" },
      { item: "證據補強程度", detail: "證據 " + list(input.evidence).length + " 項" },
      { item: "證據重新檢查結果", detail: r4 ? "已參考第 4 輪證據重新檢查" : "未取得第 4 輪結果" },
      { item: "當事人目標", detail: list(input.goals).map(txt).filter(Boolean).join("；") || "未提供，需向當事人確認" },
    ];
    h.trace.add("compare_options", "比較 " + options.length + " 種和解／解決方案；高嚴重度不利事項 " + high + " 項。");
    return {
      output: {
        options,
        negotiation_considerations: considerations,
        negotiation_scenarios: buildNegotiationScenarios(input, adverse, options),
        // Wave 10：程序費用參考（僅在提供金額時計算；不預測勝訴率、不保證和解金額）。
        procedural_cost_reference: (() => {
          const jurisdiction = txt(input.jurisdiction) || "TW";
          const amount = input.claim_amount_twd ?? input.dispute_amount_twd;
          const est = estimateTwCourtFees({ claim_amount_twd: amount, jurisdiction });
          const missing = amount === undefined || amount === null || amount === "";
          return {
            ...est,
            claim_amount_missing: missing && !est.tw_fee_calculation_blocked,
            comparison_note: est.tw_fee_calculation_blocked
              ? "非臺灣法域：不提供臺灣程序費用參考。"
              : missing
                ? "未提供請求金額（claim_amount_missing），未估算依金額計算的費用；不代為假設金額。"
                : "可用於比較和解、調解與訴訟的程序費用參考；不代表和解金額，也不預測結果。",
            guaranteed_settlement_amount: null,
          };
        })(),
        recommendation: {
          suggested_next_step: high > 0 ? "先處理高嚴重度不利事項並補強證據，再評估和解或訴訟。" : "確認事實與證據後，評估和解、協商或程序途徑。",
          decision_status: "REQUIRES_HUMAN_REVIEW",
          guarantee: null,
        },
      },
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
