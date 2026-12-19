/**
 * 臺灣法律實務文件模板（5 種）。
 * 所有模板輸出都是「AI 輔助草稿」骨架：待填欄位以「（待填）」標示，
 * 不填入任何未經查證的法條、案號或判決；一律 requires_human_review: true。
 */

export const ATTORNEY_DEMAND_LETTER_NOTICE = "AI 輔助草稿，非持牌律師出具，須由執業律師覆核簽署後始得寄發";

const TODO = "（待填）";

function numbered(items, empty = "（未提供）") {
  const arr = Array.isArray(items) ? items.filter(Boolean) : [];
  return arr.length ? arr.map((x, i) => (i + 1) + ". " + x).join("\n") : empty;
}

function section(key, heading, content, required = true) {
  return { key, heading, content: content && String(content).trim() ? String(content) : TODO, required };
}

export const TW_DOCUMENT_TEMPLATES = Object.freeze({
  civil_complaint: Object.freeze({
    id: "civil_complaint",
    name: "民事起訴狀",
    sections: ["當事人", "訴之聲明", "事實及理由", "證據清單", "法條引用", "此致法院", "具狀人與覆核欄"],
  }),
  answer_brief: Object.freeze({
    id: "answer_brief",
    name: "答辯狀",
    sections: ["案號/股別", "答辯聲明", "對事實之認否", "法律抗辯", "證據清單", "法條引用"],
  }),
  legal_attest_letter: Object.freeze({
    id: "legal_attest_letter",
    name: "存證信函",
    sections: ["寄件人/收件人/副本", "主旨", "事實經過", "催告/通知事項", "期限計算依據", "聲明"],
  }),
  attorney_demand_letter: Object.freeze({
    id: "attorney_demand_letter",
    name: "律師函",
    sections: ["標註", "受文者", "主旨", "事實與法理", "請求事項", "法條引用"],
    notice: ATTORNEY_DEMAND_LETTER_NOTICE,
  }),
  settlement_agreement: Object.freeze({
    id: "settlement_agreement",
    name: "和解書",
    sections: ["立和解書人", "和解緣由", "和解條件與給付方式", "拋棄其餘請求條款", "違約/管轄條款", "簽署欄"],
  }),
});

export const TW_DOCUMENT_TEMPLATE_IDS = Object.freeze(Object.keys(TW_DOCUMENT_TEMPLATES));

/** 將 requested_document_type（id 或中文名稱）對應到模板 id；無法對應時回傳 null。 */
export function resolveTemplateId(requested) {
  if (!requested || typeof requested !== "string") return null;
  const r = requested.trim();
  if (TW_DOCUMENT_TEMPLATES[r]) return r;
  for (const t of Object.values(TW_DOCUMENT_TEMPLATES)) if (r.includes(t.name)) return t.id;
  return null;
}

/**
 * 依模板建立結構化章節。
 * @param {string} templateId
 * @param {object} d { input, facts, claims, evidence, adverse, citationsText, deadlineBasis }
 */
export function buildTemplateSections(templateId, d) {
  const input = d.input || {};
  const factsText = numbered(d.facts);
  const claimsText = numbered(d.claims);
  const evidenceText = numbered(d.evidence);
  const adverseText = numbered(d.adverse);
  const citations = d.citationsText || "法律依據尚待查證（REQUIRES_VERIFIED_CITATION），本草稿不引用任何未經查證的法條或判決。";
  const role = input.client_role ? String(input.client_role) : TODO;
  switch (templateId) {
    case "civil_complaint":
      return [
        section("parties", "當事人", "原告：" + TODO + "（當事人地位：" + role + "）\n被告：" + TODO),
        section("claims_for_relief", "訴之聲明", claimsText),
        section("facts_and_reasons", "事實及理由", "案件概要：" + (input.case_summary || TODO) + "\n" + factsText + "\n\n對當事人不利事項（須一併評估）：\n" + adverseText),
        section("evidence_list", "證據清單", evidenceText + "\n（證據之真實性與證明力尚待查證；文件存在不等於內容真實。）"),
        section("legal_citations", "法條引用", citations),
        section("court", "此致法院", TODO + " 法院"),
        section("signer_review", "具狀人與覆核欄", "具狀人：" + TODO + "\n撰狀人：" + TODO + "\n人工覆核：" + TODO + "（日期／覆核人）\n中華民國 " + TODO + " 年 " + TODO + " 月 " + TODO + " 日"),
      ];
    case "answer_brief":
      return [
        section("case_number_division", "案號/股別", "案號：" + TODO + "\n股別：" + TODO),
        section("answer_statement", "答辯聲明", "一、原告之訴駁回。（草稿，待覆核）\n" + claimsText),
        section("admission_denial", "對事實之認否", factsText + "\n（各項事實請逐項標示承認、否認或不知；爭執事實須說明理由。）"),
        section("legal_defenses", "法律抗辯", TODO + "\n\n對當事人不利事項（須一併評估）：\n" + adverseText),
        section("evidence_list", "證據清單", evidenceText),
        section("legal_citations", "法條引用", citations),
      ];
    case "legal_attest_letter":
      return [
        section("parties", "寄件人/收件人/副本", "寄件人：" + TODO + "\n收件人：" + TODO + "\n副本：" + TODO),
        section("subject", "主旨", input.case_summary || TODO),
        section("facts", "事實經過", factsText),
        section("demand_notice", "催告/通知事項", claimsText),
        section("deadline_basis", "期限計算依據", d.deadlineBasis || "期限之計算依據尚待確認（須附計算依據與待確認條件，本草稿不推定任何期間天數）。"),
        section("declaration", "聲明", TODO),
      ];
    case "attorney_demand_letter":
      return [
        section("notice", "標註", "【" + ATTORNEY_DEMAND_LETTER_NOTICE + "】"),
        section("recipient", "受文者", TODO),
        section("subject", "主旨", input.case_summary || TODO),
        section("facts_and_law", "事實與法理", factsText + "\n\n對當事人不利事項（須一併評估）：\n" + adverseText),
        section("demands", "請求事項", claimsText),
        section("legal_citations", "法條引用", citations),
      ];
    case "settlement_agreement":
      return [
        section("parties", "立和解書人", "甲方：" + TODO + "\n乙方：" + TODO),
        section("background", "和解緣由", (input.case_summary || TODO) + "\n" + factsText),
        section("terms", "和解條件與給付方式", TODO),
        section("waiver", "拋棄其餘請求條款", "雙方同意，除本和解書所載條件外，拋棄其餘因本事件所生之請求。（草稿，範圍待覆核）"),
        section("breach_jurisdiction", "違約/管轄條款", "違約處理：" + TODO + "\n管轄：" + TODO),
        section("signatures", "簽署欄", "甲方簽章：" + TODO + "\n乙方簽章：" + TODO + "\n見證人：" + TODO + "\n日期：" + TODO),
      ];
    default:
      return null;
  }
}
