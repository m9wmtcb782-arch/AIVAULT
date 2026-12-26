/**
 * Wave 12：多法域法律聲明與警示字典。
 * 支援 TW、US、JP、EU、SG；未知或多法域代碼使用安全的 fallback。純資料、零網路。
 */

export const DISCLAIMER_JURISDICTIONS = Object.freeze(["TW", "US", "JP", "EU", "SG"]);

const STATUSES = ["CONFIRMED", "NOT VERIFIED", "REQUIRES REVIEW", "REJECTED", "PENDING"];

const TW_LABELS = Object.freeze({ CONFIRMED: "已確認", "NOT VERIFIED": "未查證", "REQUIRES REVIEW": "需覆核", REJECTED: "已駁回", PENDING: "待處理" });

const TW_BLOCKED = "跨境提示：臺灣的法定期間、法院費用與爭點分類規則只適用於臺灣法域，本案不適用，已停用；請依本案法域的法律由熟悉該法域的專業人員確認。";

function entry(jurisdiction, locale, label_zh_tw, disclaimer, labels, warning, review) {
  return Object.freeze({
    jurisdiction,
    locale,
    label_zh_tw,
    not_licensed_attorney_disclaimer: disclaimer,
    verification_status_labels: Object.freeze({ ...TW_LABELS, ...labels }),
    cross_border_tw_formula_blocked_warning: warning,
    human_review_required_notice: review,
  });
}

export const LEGAL_DISCLAIMER_DICTIONARY = Object.freeze({
  TW: entry("TW", "zh-TW", "臺灣",
    "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。",
    {},
    "跨境提示：本案以臺灣法為預設；若涉及外國當事人、外國法、外國法院或境外證據等跨境因素，仍須進行準據法（衝突法則）審查，並由專業人員確認。",
    "本內容必須經合格專業人員人工覆核後才能使用。"),
  US: entry("US", "en-US", "美國",
    "This is an AI-assisted legal analysis draft. It is not legal advice from a licensed attorney and does not create an attorney-client relationship. It must be reviewed by a qualified professional before use.（美國：AI 輔助草稿，非持牌律師意見，須經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction.（美國法域：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  JP: entry("JP", "ja-JP", "日本",
    "本内容はAIによる法的分析の下書きであり、弁護士による法律意見ではなく、弁護士と依頼者の関係を生じさせるものではありません。使用前に有資格の専門家による確認が必要です。（日本：AI 輔助草稿，非律師意見，須經專業人員覆核。）",
    { CONFIRMED: "確認済み（已確認）", "NOT VERIFIED": "未検証（未查證）", "REQUIRES REVIEW": "要確認（需覆核）", REJECTED: "却下（已駁回）", PENDING: "保留中（待處理）" },
    "越境に関する注意：台湾の法定期間・裁判費用・争点分類のルールは、台湾以外の法域では無効化されています。（日本法域：臺灣期間、費用與爭點分類規則已停用。）",
    "有資格の専門家による確認が必要です。（須人工覆核。）"),
  EU: entry("EU", "en-EU", "歐盟",
    "This is an AI-assisted legal analysis draft. It is not legal advice from a qualified lawyer and does not create a lawyer-client relationship. Laws differ between EU Member States; it must be reviewed by a qualified professional in the relevant Member State.（歐盟：AI 輔助草稿，非合格律師意見，各成員國法律不同，須經相關成員國專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction. EU and Member State rules must be checked separately.（歐盟：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  SG: entry("SG", "en-SG", "新加坡",
    "This is an AI-assisted legal analysis draft. It is not legal advice from an advocate and solicitor admitted in Singapore and does not create a solicitor-client relationship. It must be reviewed by a qualified professional before use.（新加坡：AI 輔助草稿，非新加坡執業律師意見，須經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    "Cross-border notice: Taiwan statutory-period, court-fee and issue-taxonomy formulas are disabled for this non-Taiwan jurisdiction.（新加坡：臺灣期間、費用與爭點分類規則已停用。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
});

export const FALLBACK_LEGAL_DISCLAIMERS = Object.freeze({
  ...entry("UNKNOWN", "und", "未知或多法域",
    "This is an AI-assisted legal analysis draft, not advice from a licensed lawyer, and it does not create a lawyer-client relationship. The applicable jurisdiction is unknown or involves multiple jurisdictions; the governing law must be determined and reviewed by a qualified professional.（未知或多法域：AI 輔助草稿，非持牌律師意見，須先確認準據法並經專業人員覆核。）",
    { CONFIRMED: "Confirmed（已確認）", "NOT VERIFIED": "Not verified（未查證）", "REQUIRES REVIEW": "Requires review（需覆核）", REJECTED: "Rejected（已駁回）", PENDING: "Pending（待處理）" },
    TW_BLOCKED + "（未知或多法域時，一律不套用臺灣規則。）",
    "Human review by a qualified professional is required.（須人工覆核。）"),
  fallback: true,
});

export function listSupportedDisclaimerJurisdictions() {
  return [...DISCLAIMER_JURISDICTIONS];
}

function normalizeCode(j) {
  return typeof j === "string" ? j.trim().toUpperCase() : "";
}

export function getLegalDisclaimers(jurisdiction) {
  const code = normalizeCode(jurisdiction);
  const e = LEGAL_DISCLAIMER_DICTIONARY[code];
  if (e) return { ...e, verification_status_labels: { ...e.verification_status_labels }, fallback: false, requested_jurisdiction: jurisdiction ?? null };
  return { ...FALLBACK_LEGAL_DISCLAIMERS, verification_status_labels: { ...FALLBACK_LEGAL_DISCLAIMERS.verification_status_labels }, requested_jurisdiction: jurisdiction ?? null };
}

export function getVerificationStatusLabel(status, jurisdiction = "TW") {
  const d = getLegalDisclaimers(jurisdiction);
  const s = typeof status === "string" ? status.trim().toUpperCase().replace(/_/g, " ") : "";
  const key = STATUSES.find((x) => x === s);
  return {
    status: key ?? null,
    label: key ? d.verification_status_labels[key] : "未知狀態（Unknown status）",
    recognized: Boolean(key),
    jurisdiction: d.jurisdiction,
    fallback: d.fallback,
  };
}
