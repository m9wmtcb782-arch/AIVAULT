import { getLegalDisclaimers } from "../i18n/legal-disclaimers.mjs";
/**
 * Wave 10：法庭／調解模擬交互詰問演練控制器。
 *
 * - 純函式、無狀態、零網路；execution_status: "RULE_ONLY"、origin_type: "AI_INFERENCE"、verification_status: "REQUIRES REVIEW"。
 * - 可直接接受 Master Brain 結果，或明確輸入 { adverse_facts, evidence_contradictions, burden_of_proof_matrix, timeline_consistency, case_type, jurisdiction }。
 * - 為法官、檢察官、調解委員、對造律師四種角色產生具體問題與回答風險提醒。
 * - 不預測裁判結果、不提供勝訴率；提醒不得作偽證，並提示自認與過度陳述風險。
 */
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";

export const HEARING_DRILL_ROLES = Object.freeze([
  { role: "judge", label: "法官" },
  { role: "prosecutor", label: "檢察官" },
  { role: "mediator", label: "調解委員" },
  { role: "opposing_counsel", label: "對造律師" },
]);

export const PERJURY_PROHIBITION_NOTICE =
  "回答演練問題時只能陳述自己真實經歷與有依據的內容；不得作偽證、不得教唆他人偽證，也不得捏造或修改陳述以迎合問題。";

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

/** 從 Master Brain 結果或明確輸入整理出演練素材。 */
export function extractDrillInputs(input = {}) {
  const x = input && typeof input === "object" ? input : {};
  const isMaster = Array.isArray(x.engine_results) || (x.debate && typeof x.debate === "object");
  if (!isMaster) {
    return {
      source: "explicit_inputs",
      adverse_facts: list(x.adverse_facts),
      evidence_contradictions: list(x.evidence_contradictions),
      burden_of_proof_matrix: x.burden_of_proof_matrix ?? null,
      timeline_consistency: x.timeline_consistency ?? null,
      case_type: txt(x.case_type) || null,
      jurisdiction: txt(x.jurisdiction) || "TW",
    };
  }
  const engines = list(x.engine_results);
  const e04 = engines.find((e) => e && e.engine_id === "04-evidence-analysis");
  const debateAdverse = x.debate ? list(x.debate.adverse_facts) : [];
  return {
    source: "master_brain_result",
    adverse_facts: list(x.adverse_facts).length ? list(x.adverse_facts) : debateAdverse,
    evidence_contradictions: e04 && e04.output ? list(e04.output.evidence_contradictions) : [],
    burden_of_proof_matrix: e04 && e04.output ? e04.output.burden_of_proof_matrix ?? null : null,
    timeline_consistency: x.timeline_consistency ?? null,
    case_type: x.issue_taxonomy_match && x.issue_taxonomy_match.best_match ? x.issue_taxonomy_match.best_match.case_type_id : null,
    jurisdiction: txt(x.jurisdiction) || txt(x.jurisdiction_guard && x.jurisdiction_guard.jurisdiction) || txt(x.jurisdiction_guard && x.jurisdiction_guard.jurisdiction_input) || "TW",
  };
}

function matrixRows(m) {
  if (!m) return [];
  if (Array.isArray(m)) return m;
  return list(m.rows ?? m.matrix ?? m.items);
}

function baseQuestion(role, n, source_kind, source_ref, question, focus) {
  return { question_id: role + "-q-" + n, role, source_kind, source_ref, question, focus };
}

function questionsForRole(role, d) {
  const qs = [];
  const add = (kind, ref, q, focus) => qs.push(baseQuestion(role, qs.length + 1, kind, ref, q, focus));
  const adverse = d.adverse_facts.filter((a) => a && typeof a === "object");
  const contradictions = d.evidence_contradictions.filter((c) => c && typeof c === "object");
  const rows = matrixRows(d.burden_of_proof_matrix).filter((r) => r && typeof r === "object");
  const tl = d.timeline_consistency && typeof d.timeline_consistency === "object" ? d.timeline_consistency : null;
  const tlIssues = tl ? list(tl.issues) : [];
  const urgent = tl ? list(tl.urgent_period_warnings) : [];

  for (const a of adverse.slice(0, 6)) {
    const desc = txt(a.description) || txt(a.adverse_id);
    const ref = txt(a.adverse_id) || null;
    if (role === "judge") add("adverse_fact", ref, "關於「" + desc + "」，你有什麼具體說明？有哪些證據可以支持你的說明？", "不利事項的說明與舉證");
    if (role === "prosecutor") add("adverse_fact", ref, "「" + desc + "」這件事，你當時實際做了什麼、知道什麼？請依時間順序說明。", "行為經過與主觀認知");
    if (role === "mediator") add("adverse_fact", ref, "對於「" + desc + "」，你認為雙方可以怎麼處理？你能接受的方案範圍是什麼？", "爭點與可協商範圍");
    if (role === "opposing_counsel") add("adverse_fact", ref, "你剛才提到的內容，和「" + desc + "」是否矛盾？請具體回答是或不是，並說明依據。", "不利事項的矛盾追問");
  }
  for (const c of contradictions.slice(0, 4)) {
    const detail = txt(c.detail) || list(c.evidence_ids).join("、");
    const ref = txt(c.contradiction_id) || null;
    if (role === "judge") add("evidence_contradiction", ref, "證據之間有矛盾：「" + detail + "」。你認為應以哪一項為準？理由是什麼？", "矛盾證據的取捨");
    if (role === "prosecutor") add("evidence_contradiction", ref, "證據顯示：「" + detail + "」。哪一份是原始資料？取得過程如何？", "證據來源與真實性");
    if (role === "mediator") add("evidence_contradiction", ref, "雙方對「" + detail + "」的說法不同，是否願意一起核對原始文件？", "釐清事實以利調解");
    if (role === "opposing_counsel") add("evidence_contradiction", ref, "你提出的證據與「" + detail + "」不一致，你如何解釋？", "證據不一致的攻擊");
  }
  for (const r of rows.slice(0, 4)) {
    const label = txt(r.statement) || txt(r.claim_statement) || txt(r.issue) || txt(r.claim_id) || txt(r.row_id) || "該項主張";
    const gaps = list(r.gaps ?? r.evidence_gaps).map((g) => (typeof g === "string" ? g : txt(g && g.description))).filter(Boolean);
    const ref = txt(r.claim_id) || txt(r.row_id) || null;
    const gapText = gaps.length ? "目前缺口：" + gaps.join("；") + "。" : "";
    if (role === "judge") add("burden_of_proof", ref, "關於「" + label + "」，應由誰負舉證責任？你目前提出了哪些證據？" + gapText, "舉證責任與證據");
    if (role === "prosecutor") add("burden_of_proof", ref, "「" + label + "」有哪些客觀證據可以佐證？是否還有其他人可以作證？" + gapText, "客觀證據");
    if (role === "mediator") add("burden_of_proof", ref, "如果「" + label + "」的證據不足，你是否願意考慮其他解決方式？" + gapText, "證據不足時的調解選擇");
    if (role === "opposing_counsel") add("burden_of_proof", ref, "「" + label + "」除了你自己的說法，還有什麼證據？" + gapText, "舉證不足的攻擊");
  }
  for (const i of tlIssues.slice(0, 4)) {
    const msg = txt(i.message);
    const ref = txt(i.issue_id) || null;
    if (role === "judge") add("timeline", ref, "時間軸有疑點：" + msg + " 請說明正確的時間順序。", "時間順序");
    if (role === "prosecutor") add("timeline", ref, "關於時間：" + msg + " 你是依什麼記得或記錄這些日期的？", "日期依據");
    if (role === "mediator") add("timeline", ref, "雙方對時間的說法：" + msg + " 是否可以一起確認日期？", "確認時間");
    if (role === "opposing_counsel") add("timeline", ref, "你的時間陳述有問題：" + msg + " 你如何解釋？", "時間矛盾攻擊");
  }
  for (const w of urgent.slice(0, 2)) {
    const ref = txt(w.rule_id) || null;
    if (role === "judge") add("period", ref, "關於期間：「" + txt(w.label) + "」，你是何時收到相關文件？請提出送達證明。", "期間與送達");
    if (role === "prosecutor") add("period", ref, "你是什麼時候知道這件事的？有什麼資料可以證明知悉時間？", "知悉時間");
    if (role === "mediator") add("period", ref, "時間可能接近期限，你是否希望盡快進入調解程序？", "程序時程");
    if (role === "opposing_counsel") add("period", ref, "你的請求是否已超過期間？請說明起算日。", "期間抗辯");
  }
  if (!qs.length) {
    const generic = {
      judge: "請簡要說明你的請求內容，以及支持請求的主要事實與證據。",
      prosecutor: "請依時間順序說明事情經過。",
      mediator: "你希望透過調解達成什麼結果？",
      opposing_counsel: "你的主張有哪些證據支持？",
    };
    add("general", null, generic[role], "基本說明");
  }
  return qs;
}

function remindersForRole(role, d) {
  const motions = {
    judge: ["聲請傳喚證人", "聲請調閱相關文書或紀錄", "聲請鑑定（如有必要）"],
    prosecutor: ["聲請調查有利的證據", "提出相關文件或影像紀錄", "聲請傳喚證人"],
    mediator: ["整理雙方都同意提出的文件", "確認是否需要第三方資料協助釐清"],
    opposing_counsel: ["針對對造提出的證據聲請調查其真實性", "聲請提出對造持有的相關文件"],
  };
  return {
    perjury_prohibition_notice: PERJURY_PROHIBITION_NOTICE,
    admission_risk_warning: "注意訴訟上自認風險：對不利於己的事實，未經確認不要輕易承認；也避免過度陳述與問題無關的內容。回答前可先確認問題的意思，不確定的事項可以說「需要查證」或「不記得」。",
    evidence_investigation_motions: {
      directions: motions[role],
      decision_by: "是否提出聲請，須由當事人自行決定，或諮詢執業律師後決定。",
      requires_human_review: true,
    },
  };
}

function guardrails() {
  return {
    no_deterministic_ruling_prediction: true,
    no_win_rate_prediction: true,
    requires_human_review: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    execution_status: "RULE_ONLY",
    origin_type: "AI_INFERENCE",
    verification_status: "REQUIRES REVIEW",
  };
}

/**
 * @param {object} input 明確輸入或 Master Brain 結果
 * @param {object} [options] { roles?: string[] }
 */
export function runHearingDrill(input = {}, options = {}) {
  const d = extractDrillInputs(input);
  const wanted = Array.isArray(options.roles) && options.roles.length ? options.roles : HEARING_DRILL_ROLES.map((r) => r.role);
  const roles = HEARING_DRILL_ROLES.filter((r) => wanted.includes(r.role)).map((r) => ({
    role: r.role,
    label: r.label,
    questions: questionsForRole(r.role, d),
    answer_risk_reminders: remindersForRole(r.role, d),
    ...guardrails(),
  }));
  return {
    drill_version: "hearing-drill-controller-v1",
    input_source: d.source,
    case_type: d.case_type,
    jurisdiction: d.jurisdiction,
    roles_covered: roles.map((r) => r.role),
    role_drills: roles,
    source_counts: {
      adverse_facts: d.adverse_facts.length,
      evidence_contradictions: d.evidence_contradictions.length,
      burden_of_proof_rows: matrixRows(d.burden_of_proof_matrix).length,
      timeline_issues: d.timeline_consistency ? list(d.timeline_consistency.issues).length : 0,
    },
    perjury_prohibition_notice: PERJURY_PROHIBITION_NOTICE,
    simulation_notice: "本演練只產生可能被問到的問題與回答風險提醒，用於準備；不代表法官、檢察官、調解委員或對造律師實際會這樣提問，也不預測任何結果。",
    external_calls: 0,
    ai_reasoning_performed: false,
    ...guardrails(),
    jurisdiction_disclaimer_bundle: getLegalDisclaimers(d.jurisdiction),
  };
}
