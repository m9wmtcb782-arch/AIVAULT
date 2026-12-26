/**
 * Wave 15：對造書狀結構化反駁分析。
 * 純函式、無狀態、零網路。不捏造案號、法條或勝訴率；對造引用未經查證者一律 NOT VERIFIED。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";
import { getLegalDisclaimers } from "../i18n/legal-disclaimers.mjs";

export const OPPONENT_BRIEF_TYPES = Object.freeze({ complaint: "起訴狀", answer: "答辯狀", legal_notice: "存證信函", other: "其他" });

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

const STATUTE_RE = /(?:(?![依按據援引及與和或參查見如])[\u4e00-\u9fff]){1,12}?(?:法|條例|規則|辦法)第\s*[0-9０-９一二三四五六七八九十百千]+\s*條(?:之\s*[0-9０-９一二三四五六七八九十]+)?/g;
const CASE_NO_RE = /(?:(?:(?![依按據援引及與和或參查見如條])[\u4e00-\u9fff]){2,12}法院)?\s*[0-9０-９]{2,3}\s*年度\s*[\u4e00-\u9fff]{1,6}\s*字\s*第\s*[0-9０-９]+\s*號/g;
const DATE_RE = /(?:(\d{4})[\/\-年]|(\d{2,3})\s*年)\s*(\d{1,2})\s*[\/\-月]\s*(\d{1,2})\s*日?/g;
const AMOUNT_RE = /(?:新臺幣|新台幣|NT\$)?\s*([0-9０-９][0-9０-９,，]*)\s*(萬)?\s*元/g;
const DENIAL_RE = /(否認|並無|未曾|沒有|不實|並未)/;

const norm = (s) => String(s ?? "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, "");

function briefConfirmed(input) {
  const stage = txt(input.evidence_stage);
  const vs = txt(input.verification_status);
  return input.confirmed_by_user === true && (stage === "" || stage === "CONFIRMED_EVIDENCE") || (stage === "CONFIRMED_EVIDENCE" && (vs === "CONFIRMED" || input.confirmed_by_user === true));
}

function splitSentences(text) {
  return text.split(/(?<=[。！？!?\n])/).map((s) => s.trim()).filter((s) => s.length >= 4);
}

function datesIn(s) {
  const out = [];
  for (const m of s.matchAll(DATE_RE)) {
    const y = m[1] ? Number(m[1]) : Number(m[2]) + 1911;
    out.push(y + "-" + String(Number(m[3])).padStart(2, "0") + "-" + String(Number(m[4])).padStart(2, "0"));
  }
  return out;
}

function amountsIn(s) {
  const out = [];
  for (const m of s.matchAll(AMOUNT_RE)) {
    let n = Number(norm(m[1]).replace(/[,，]/g, ""));
    if (m[2]) n *= 10000;
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function ourDates(input) {
  return list(input.our_timeline).map((e, i) => ({ id: txt(e && (e.event_id ?? e.id)) || "tl-" + (i + 1), date: txt(e && e.date).slice(0, 10), description: txt(e && (e.description ?? e.event)) })).filter((e) => e.date);
}

function ourAmountRecords(input) {
  const out = [];
  for (const [kind, arr] of [["evidence", list(input.our_evidence)], ["fact", list(input.our_facts)]]) {
    arr.forEach((r, i) => {
      const t = typeof r === "string" ? r : txt(r && (r.description ?? r.statement ?? r.ocr_text ?? r.text ?? r.title));
      const amts = typeof r === "object" && r && typeof r.amount === "number" ? [r.amount, ...amountsIn(t)] : amountsIn(t);
      if (amts.length) out.push({ kind, id: txt(r && (r.id ?? r.evidence_id ?? r.fact_id)) || kind + "-" + (i + 1), text: t, amounts: amts });
    });
  }
  return out;
}

function verifiedSet(input) {
  const set = new Set();
  for (const c of list(input.verified_citations)) {
    if (!c) continue;
    const status = typeof c === "string" ? null : txt(c.verification_status);
    if (status !== "CONFIRMED") continue;
    for (const k of typeof c === "string" ? [c] : [c.citation, c.text, c.case_number, c.title, c.source_id]) if (txt(k)) set.add(norm(k));
  }
  return set;
}

export function analyzeOpponentBrief(input = {}, options = {}) {
  const x = input && typeof input === "object" ? input : { brief_text: String(input ?? "") };
  const rec = x.opponent_brief && typeof x.opponent_brief === "object" ? x.opponent_brief : x;
  const text = txt(rec.brief_text) || txt(x.opponent_brief_text) || (typeof x.opponent_brief === "string" ? x.opponent_brief : "");
  const briefType = OPPONENT_BRIEF_TYPES[rec.brief_type] ? rec.brief_type : "other";
  const jurisdiction = txt(options.jurisdiction) || txt(rec.jurisdiction) || txt(x.jurisdiction) || "TW";
  const confirmed = briefConfirmed(rec);
  const origin = confirmed ? "DOCUMENT_RECORD" : "CLIENT_STATEMENT";
  const sentences = splitSentences(text);

  const opponent_claims = sentences
    .filter((s) => !/^(此致|中\s*華\s*民\s*國)/.test(s))
    .map((s, i) => ({
      claim_id: "opp-claim-" + (i + 1),
      text: s,
      claim_kind: /(民法|刑法|法第|條)/.test(s) ? "legal" : "factual",
      denial: DENIAL_RE.test(s),
      origin_type: origin,
      source_ref_id: txt(rec.brief_id) || "opponent-brief",
      verification_status: confirmed ? "REQUIRES REVIEW" : "NOT VERIFIED",
      ...(confirmed ? {} : { unconfirmed_downgrade_notice: "對造書狀尚未經使用者確認為已確認證據；此內容視為轉述，不得當作已確認的文件記載。" }),
    }));

  const verified = verifiedSet({ verified_citations: x.verified_citations ?? rec.verified_citations });
  const authorities = [];
  const seen = new Set();
  for (const [kind, re] of [["statute", STATUTE_RE], ["court_case_number", CASE_NO_RE]]) {
    for (const m of text.matchAll(re)) {
      const cite = m[0].trim();
      const key = kind + "|" + norm(cite);
      if (seen.has(key)) continue;
      seen.add(key);
      const isVerified = [...verified].some((v) => v.includes(norm(cite)) || norm(cite).includes(v));
      authorities.push({
        authority_id: "opp-auth-" + (authorities.length + 1),
        kind,
        citation: cite,
        mentioned_by: "opponent_brief",
        origin_type: origin,
        verification_status: isVerified ? "CONFIRMED" : "NOT VERIFIED",
        requires_bot02_or_official_verification: !isVerified,
        note: isVerified ? "此引用出現在已驗證清單中，仍須人工覆核。" : "對造書狀提及的引用，未經 Bot 02 或官方來源查證；不代表該法條或裁判存在或其內容如對造所述。",
      });
    }
  }

  const conflicts = [];
  const tl = ourDates(x);
  const ourTlDates = new Set(tl.map((e) => e.date));
  const amounts = ourAmountRecords(x);
  const ourAmounts = new Set(amounts.flatMap((a) => a.amounts));
  for (const s of sentences) {
    for (const d of datesIn(s)) {
      if (ourTlDates.size && !ourTlDates.has(d)) {
        conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "date_not_in_our_timeline", opponent_text: s, opponent_date: d, our_timeline_dates: [...ourTlDates], origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
      }
    }
    const oppAmounts = amountsIn(s);
    for (const a of oppAmounts) {
      if (ourAmounts.size && !ourAmounts.has(a)) {
        conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "amount_mismatch", opponent_text: s, opponent_amount_twd: a, our_amounts_twd: [...ourAmounts], our_record_ids: amounts.map((r) => r.id), origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
      }
    }
    if (DENIAL_RE.test(s)) {
      const hits = [...list(x.our_facts).map((f, i) => ({ id: txt(f && f.id) || "fact-" + (i + 1), t: typeof f === "string" ? f : txt(f && f.statement) })), ...list(x.our_evidence).map((e, i) => ({ id: txt(e && (e.id ?? e.evidence_id)) || "evidence-" + (i + 1), t: typeof e === "string" ? e : txt(e && (e.description ?? e.ocr_text)) }))]
        .filter((r) => r.t && [...r.t.replace(/（.*?）/g, "")].some((_, k, arr) => k + 2 <= arr.length && s.includes(arr.slice(k, k + 2).join("")) && !/否認|並無/.test(arr.slice(k, k + 2).join(""))));
      if (hits.length) conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "factual_denial", opponent_text: s, our_related_ids: [...new Set(hits.map((h) => h.id))], origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
    }
  }

  const rebuttal_angles = [];
  const angle = (basis, text2, refs) => rebuttal_angles.push({ angle_id: "reb-" + (rebuttal_angles.length + 1), basis, suggestion: text2, related_ids: refs, origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW", requires_human_review: true });
  for (const c of conflicts) {
    if (c.kind === "date_not_in_our_timeline") angle("timeline", "對造提到的日期 " + c.opponent_date + " 不在我方時間軸中，可核對原始文件並要求對造說明日期依據。", [c.conflict_id]);
    if (c.kind === "amount_mismatch") angle("amount", "對造提到的金額 " + c.opponent_amount_twd + " 與我方紀錄不同，可提出匯款、發票或對帳單核對。", [c.conflict_id]);
    if (c.kind === "factual_denial") angle("denial", "對造否認的事實與我方事實或證據相關，可整理對應證據並說明其來源。", [c.conflict_id]);
  }
  const unverified = authorities.filter((a) => a.verification_status !== "CONFIRMED");
  if (unverified.length) angle("citation", "對造引用的 " + unverified.length + " 項法條或字號尚未查證，可請其提出原文，並交由 Bot 02 或官方來源核對。", unverified.map((a) => a.authority_id));
  if (!rebuttal_angles.length) angle("general", "逐項比對對造主張與我方事實、證據，列出需要補充說明或證據的部分。", []);

  const supplemental = [
    { item_id: "sup-1", label: "對造書狀原本或完整影本", reason: "確認對造主張與引用的完整內容" },
    ...(conflicts.some((c) => c.kind === "date_not_in_our_timeline") ? [{ item_id: "sup-2", label: "能證明相關日期的原始文件（契約、簽收、送達紀錄）", reason: "核對日期衝突" }] : []),
    ...(conflicts.some((c) => c.kind === "amount_mismatch") ? [{ item_id: "sup-3", label: "匯款紀錄、發票或對帳單", reason: "核對金額衝突" }] : []),
    ...(unverified.length ? [{ item_id: "sup-4", label: "對造所引法條或裁判的原文", reason: "查證對造引用" }] : []),
  ].map((s) => ({ ...s, document_existence_does_not_prove_authenticity: true, verification_status: "REQUIRES REVIEW" }));

  return {
    analyzer_version: "opponent-brief-analyzer-v1",
    brief_type: briefType,
    brief_type_label: OPPONENT_BRIEF_TYPES[briefType],
    brief_confirmed: confirmed,
    brief_origin_type: origin,
    ...(confirmed ? {} : { unconfirmed_downgrade_notice: "對造書狀未確認：擷取的主張標示為 CLIENT_STATEMENT，且 verification_status 為 NOT VERIFIED。" }),
    brief_present: Boolean(text),
    jurisdiction,
    opponent_claims,
    opponent_cited_authorities: authorities,
    unverified_opponent_citations: unverified.map((a) => ({ authority_id: a.authority_id, citation: a.citation, kind: a.kind, verification_status: "NOT VERIFIED" })),
    conflicts_with_our_case: conflicts,
    rebuttal_angles,
    supplemental_evidence_checklist: supplemental,
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    no_win_rate_prediction: true,
    no_deterministic_ruling_prediction: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    jurisdiction_disclaimer_bundle: getLegalDisclaimers(jurisdiction),
    ai_reasoning_performed: false,
    external_calls: 0,
  };
}
