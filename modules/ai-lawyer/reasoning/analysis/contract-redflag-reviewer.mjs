/**
 * Wave 9：契約／借據／和解書 10 類高風險條款純規則掃描。
 *
 * - 輸入可以是已確認證據（stage: "CONFIRMED_EVIDENCE" 且 verification_status: "CONFIRMED" 或 confirmed_by_user: true），
 *   或未經確認的文字。未經確認時 evidence_confirmed: false，並降為 REQUIRES REVIEW。
 * - 所有發現都是 AI_INFERENCE、RULE_ONLY、REQUIRES REVIEW；不寫死條文正文或條號。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";

const rule = (rule_id, label, patterns, risk_level, risk_explanation, revision_direction) =>
  Object.freeze({ rule_id, label, patterns: Object.freeze(patterns.map((p) => new RegExp(p, "g"))), risk_level, risk_explanation, revision_direction });

export const TW_CONTRACT_REDFLAG_RULES = Object.freeze([
  rule("excessive_liquidated_damages", "過高違約金", ["違約金[^。；\\n]{0,20}(每日|每天|按日)[^。；\\n]{0,10}(\\d+(\\.\\d+)?\\s*[%％]|千分之)", "(懲罰性)?違約金[^。；\\n]{0,15}(契約總價|總金額|全部價金|全額)", "違約金[^。；\\n]{0,10}(\\d{2,})\\s*[%％]", "(按日|每日|每天)[^。；\\n]{0,10}違約金[^。；\\n]{0,10}(\\d+(\\.\\d+)?\\s*[%％]|千分之|百分之)", "違約金[^。；\\n]{0,15}千分之\s*(\d+|[一二三四五六七八九十]+)"], "high", "違約金以高比例、按日累計或契約總額計算，可能明顯過高而有被酌減或認定不公平的風險。", "改以實際損害為基準設定合理上限，避免按日無限累計或與契約總額掛鉤。"),
  rule("unilateral_exemption", "片面免責", ["(概不負責|概不退費|一概不負責|不負任何責任|免除[^。；\\n]{0,6}一切責任|任何情形[^。；\\n]{0,10}不負)", "(本公司|甲方|出租人|貸與人)[^。；\\n]{0,10}不負(賠償|損害)?責任"], "high", "一方預先免除自己的全部或重大責任，可能使對方失去救濟，對消費者或弱勢一方顯失公平。", "限縮免責範圍，故意或重大過失造成的損害不應事先免除，並保留法定責任。"),
  rule("unfair_non_compete", "不當競業", ["競業禁止[^。；\\n]{0,30}(\\d+\\s*年|全球|全世界|所有地區)", "離職後[^。；\\n]{0,10}(\\d+\\s*年|二年|三年|五年)[^。；\\n]{0,10}不得[^。；\\n]{0,10}(從事|任職)", "競業禁止[^。；\\n]{0,20}(未約定|無)補償"], "medium", "競業禁止的期間、區域或職業範圍過廣，或未提供合理補償，可能對離職者造成過大限制。", "限縮期間、區域與業務範圍，並約定合理補償。"),
  rule("unilateral_arbitrary_termination", "單方任意解約", ["(甲方|本公司|出租人|貸與人)[^。；\\n]{0,10}得?隨時[^。；\\n]{0,10}(終止|解除)[^。；\\n]{0,10}(契約|合約|租約)?[^。；\\n]{0,10}(不需|無須|毋庸)[^。；\\n]{0,6}(理由|通知)", "得隨時終止本契約[^。；\\n]{0,10}(不需|無須)"], "high", "一方可以不附理由、不經通知任意終止契約，使另一方的契約利益欠缺保障。", "約定終止事由、合理預告期間與必要的補償或結算方式。"),
  rule("unfavorable_jurisdiction_clause", "不利合意管轄", ["合意[^。；\\n]{0,6}以[^。；\\n]{0,10}法院為[^。；\\n]{0,6}(第一審)?管轄法院", "由[^。；\\n]{0,10}法院管轄", "專屬[^。；\\n]{0,10}法院管轄"], "medium", "約定由特定法院管轄，可能使一方必須到較遠或不便的法院應訴。", "確認管轄法院對雙方是否公平，必要時改為依法定管轄或約定較中立的法院。"),
  rule("blank_promissory_note_auth", "空白本票授權", ["空白本票", "授權[^。；\\n]{0,10}(填載|填寫|補充填寫)[^。；\\n]{0,10}(本票|金額|到期日)", "(本票)[^。；\\n]{0,10}(金額|到期日)[^。；\\n]{0,6}空白", "授權[^。；\\n]{0,15}填寫[^。；\\n]{0,10}(金額)"], "high", "簽發金額或到期日空白的本票並授權他人填寫，可能導致被填入超出預期的金額。", "避免簽發空白票據；如必須使用，應明確限定授權填寫的範圍與上限並留存紀錄。"),
  rule("missing_essential_terms", "缺日期／簽章／金額", [], "medium", "契約缺少日期、簽章或金額等重要內容，可能影響成立、生效時點或內容確定性的判斷。", "補齊簽約日期、雙方簽章或印章，以及金額與付款條件。"),
  rule("auto_renewal_trap", "自動續約陷阱", ["自動續約", "自動延長", "視為續約", "逾期未[^。；\\n]{0,10}(通知|表示)[^。；\\n]{0,10}(自動|視為)[^。；\\n]{0,6}(續約|延長)"], "medium", "契約到期自動續約，若未清楚約定通知期限與方式，可能使一方在不知情下延長義務。", "明確約定續約通知期限、通知方式，並在到期前提醒。"),
  rule("excessive_nda_pii_clause", "過度保密／個資條款", ["永久保密", "無限期保密", "保密義務[^。；\\n]{0,10}(永久|無限期)", "(概括|一併)同意[^。；\\n]{0,15}(個人資料|個資)[^。；\\n]{0,15}(提供|利用|揭露)[^。；\\n]{0,10}(任何|第三)", "不得[^。；\\n]{0,10}(向|對)[^。；\\n]{0,6}(主管機關|法院)[^。；\\n]{0,6}(申訴|檢舉|提出)"], "medium", "保密期間無限或概括同意提供個人資料，甚至限制向主管機關申訴，可能過度限制一方權利。", "限定保密期間與範圍，個資利用應具體告知目的，並保留依法申訴或作證的權利。"),
  rule("waiver_of_statutory_defenses", "放棄法定抗辯權", ["放棄[^。；\\n]{0,10}(一切|所有)?[^。；\\n]{0,6}(抗辯|先訴抗辯)", "(拋棄|捨棄)[^。；\\n]{0,10}(抗辯權|抗辯)", "不得[^。；\\n]{0,6}(主張|行使)[^。；\\n]{0,6}(任何)?抗辯"], "high", "事先放棄法定抗辯權，可能使一方即使有理由也無法主張。", "刪除概括放棄抗辯的文字，保留依法可以主張的抗辯。"),
]);

export const TW_CONTRACT_REDFLAG_RULE_IDS = Object.freeze(TW_CONTRACT_REDFLAG_RULES.map((r) => r.rule_id));

const txt = (v) => (typeof v === "string" ? v.trim() : "");

function extractText(input) {
  if (typeof input === "string") return { text: input, record: null };
  const r = input && typeof input === "object" ? input : {};
  const parts = [r.text, r.contract_text, r.ocr_text, r.content];
  if (Array.isArray(r.pages)) for (const p of r.pages) parts.push(typeof p === "string" ? p : p && (p.text || p.ocr_text));
  return { text: parts.filter((x) => typeof x === "string").join("\n"), record: r };
}

function isConfirmed(record) {
  if (!record) return false;
  return record.stage === "CONFIRMED_EVIDENCE" && (record.verification_status === "CONFIRMED" || record.confirmed_by_user === true || record.user_confirmed === true);
}

function excerpt(text, index, len) {
  const start = Math.max(0, index - 15);
  return text.slice(start, Math.min(text.length, index + len + 25)).replace(/\s+/g, " ").trim();
}

function baseFinding(r) {
  return {
    rule_id: r.rule_id,
    label: r.label,
    risk_level: r.risk_level,
    risk_explanation: r.risk_explanation,
    revision_direction: r.revision_direction,
    execution_status: "RULE_ONLY",
    origin_type: "AI_INFERENCE",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    statute_text_pending_bot02: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
  };
}

const DATE_RE = /(\d{4}[-/.年]\s?\d{1,2}[-/.月]\s?\d{1,2}日?)|(\d{2,3}\s?年\s?\d{1,2}\s?月\s?\d{1,2}\s?日)/;
const SIGN_RE = /(簽名|簽署|簽章|蓋章|用印|印章|立契約書人|甲方簽|乙方簽)/;
const AMOUNT_RE = /((新臺幣|新台幣|NT\$|\$)\s?[\d,]+)|([\d,，]+\s?(元|萬))/;

/**
 * @param {string|object} input 文字，或 { text | contract_text | ocr_text, stage, verification_status, confirmed_by_user }
 */
export function reviewContractRedFlags(input = "", options = {}) {
  const { text, record } = extractText(input);
  const confirmed = isConfirmed(record) || (typeof input === "string" && options.confirmed_evidence === true);
  const findings = [];
  for (const r of TW_CONTRACT_REDFLAG_RULES) {
    if (r.rule_id === "missing_essential_terms") {
      const missing = [];
      if (!DATE_RE.test(text)) missing.push("日期");
      if (!SIGN_RE.test(text)) missing.push("簽章");
      if (!AMOUNT_RE.test(text)) missing.push("金額");
      if (missing.length) findings.push({ finding_id: "rf-" + (findings.length + 1), ...baseFinding(r), matched_excerpt: null, missing_elements: missing, missing_element_explanation: "未在文字中辨識到：" + missing.join("、") + "。可能是原文確實缺少，也可能是 OCR 未辨識，須人工核對原文。" });
      continue;
    }
    const seen = new Set();
    for (const re of r.patterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex += 1; continue; }
        const key = m.index + ":" + m[0];
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push({ finding_id: "rf-" + (findings.length + 1), ...baseFinding(r), matched_excerpt: excerpt(text, m.index, m[0].length), match_index: m.index });
        if (seen.size >= 5) break;
      }
    }
  }
  const byRule = Object.fromEntries(TW_CONTRACT_REDFLAG_RULE_IDS.map((id) => [id, findings.filter((f) => f.rule_id === id).length]));
  return {
    reviewer_version: "contract-redflag-reviewer-v1",
    evidence_confirmed: confirmed,
    input_stage: record ? record.stage ?? null : null,
    downgraded_reason: confirmed ? null : "輸入不是經使用者確認的 CONFIRMED_EVIDENCE；OCR 或未確認文字不能當作已查證的契約證據，掃描結果僅供人工核對原文之用。",
    text_length: text.length,
    findings,
    finding_count: findings.length,
    findings_by_rule: byRule,
    triggered_rules: TW_CONTRACT_REDFLAG_RULE_IDS.filter((id) => byRule[id] > 0),
    highest_risk_level: findings.some((f) => f.risk_level === "high") ? "high" : findings.length ? "medium" : "none",
    execution_status: "RULE_ONLY",
    origin_type: "AI_INFERENCE",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    statute_text_pending_bot02: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    ai_reasoning_performed: false,
    external_calls: 0,
    note: "關鍵詞規則掃描只標示可能的風險條款，不代表條款無效或違法；法律依據待 Bot 02 核驗。",
  };
}
