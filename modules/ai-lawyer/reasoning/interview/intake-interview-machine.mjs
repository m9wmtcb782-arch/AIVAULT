/**
 * Wave 5：多輪主動律師訪談狀態機（純函式、不可變狀態更新）。
 *
 * 六個階段（固定順序）：
 *   initial_intake → fact_gap_probing → evidence_collection → timeline_verification → adverse_fact_check → ready_for_reasoning
 *
 * - 依 5 大案件類別產生針對缺漏的追問；每輪最多 3 題，仍有多個缺漏時回 2–3 題。
 * - 當事人回答寫回結構化案件的 facts、timeline、evidence、adverse_facts。
 * - 強制不利事實探詢：adverse_fact_check 未完成前，不得進入 ready_for_reasoning。
 * - 不連網、不呼叫模型；問題由規則產生，execution_status 為 RULE_ONLY。
 */

export const INTERVIEW_STAGES = Object.freeze([
  "initial_intake",
  "fact_gap_probing",
  "evidence_collection",
  "timeline_verification",
  "adverse_fact_check",
  "ready_for_reasoning",
]);

export const MAX_QUESTIONS_PER_TURN = 3;

const q = (id, question, target, extra = {}) => Object.freeze({ question_id: id, question, target, ...extra });

const COMMON_INTAKE = [
  q("in-role", "您在這個案件中的身分是什麼（例如請求的一方、被請求的一方、告訴人或被告）？", "case", { field: "client_role" }),
  q("in-story", "請用自己的話說明事情的經過。", "facts", { favors: "neutral" }),
  q("in-goal", "您希望透過這個案件達成什麼結果？", "case", { field: "goals" }),
];

const CATEGORY_QUESTIONS = {
  civil_contract: {
    fact_gap_probing: [
      q("cc-contract", "雙方是否簽有契約？契約的主要內容（標的、金額、期限）是什麼？", "facts", { favors: "neutral" }),
      q("cc-performance", "雙方各自履行了哪些義務？哪一部分沒有履行或履行不符合約定？", "facts", { favors: "neutral" }),
      q("cc-breach", "對方是在什麼時候、以什麼方式違約的？", "facts", { favors: "client" }),
      q("cc-damage", "因為這件事，您實際受到哪些損失？", "facts", { favors: "client" }),
    ],
    evidence_collection: [
      q("cc-ev-contract", "是否有契約書、報價單或訂單等文件？", "evidence"),
      q("cc-ev-comm", "是否保留雙方的對話紀錄、email 或存證信函？", "evidence"),
      q("cc-ev-payment", "是否有付款、匯款或收據等紀錄？", "evidence"),
    ],
  },
  tort_damages: {
    fact_gap_probing: [
      q("td-act", "造成損害的行為是什麼？是誰做的？", "facts", { favors: "client" }),
      q("td-harm", "您受到哪些人身、財產或其他損害？", "facts", { favors: "client" }),
      q("td-cause", "損害和對方的行為之間有什麼關聯？", "facts", { favors: "client" }),
      q("td-knowledge", "您是什麼時候知道受到損害，以及知道是誰造成的？", "timeline", { date_key: "knowledge_date" }),
    ],
    evidence_collection: [
      q("td-ev-medical", "是否有診斷證明、醫療費用收據或修復估價？", "evidence"),
      q("td-ev-scene", "是否有現場照片、錄影或目擊證人？", "evidence"),
      q("td-ev-report", "是否有報案紀錄、事故鑑定或相關機關的紀錄？", "evidence"),
    ],
  },
  criminal_complaint_defense: {
    fact_gap_probing: [
      q("cr-role", "您是提出告訴的一方，還是被指控的一方？", "case", { field: "client_role_detail" }),
      q("cr-conduct", "被指控或您要告訴的行為具體是什麼？", "facts", { favors: "neutral" }),
      q("cr-knowledge", "如果是告訴乃論的案件，您是什麼時候知道行為人是誰的？", "timeline", { date_key: "knowledge_date" }),
      q("cr-procedure", "目前是否已報案、收到傳票或通知？進度如何？", "facts", { favors: "neutral" }),
    ],
    evidence_collection: [
      q("cr-ev-records", "是否有對話紀錄、貼文截圖或其他紀錄？", "evidence"),
      q("cr-ev-witness", "是否有證人可以說明經過？", "evidence"),
      q("cr-ev-official", "是否有警方、檢察署或法院的文書？", "evidence"),
    ],
  },
  labor_dispute: {
    fact_gap_probing: [
      q("lb-employment", "您的到職日、職稱與每月工資是多少？", "facts", { favors: "neutral" }),
      q("lb-event", "雇主做了什麼（例如解僱、調動、積欠工資）？理由是什麼？", "facts", { favors: "client" }),
      q("lb-notice", "雇主是否有提前通知？通知日期是哪一天？", "timeline", { date_key: "notice_date" }),
      q("lb-claims", "您想請求哪些項目（例如資遣費、預告工資、積欠工資）？", "case", { field: "goals" }),
    ],
    evidence_collection: [
      q("lb-ev-contract", "是否有勞動契約、工作規則或到職資料？", "evidence"),
      q("lb-ev-pay", "是否有薪資單、匯款紀錄或出勤紀錄？", "evidence"),
      q("lb-ev-notice", "是否有解僱通知、對話紀錄或勞資爭議調解紀錄？", "evidence"),
    ],
  },
  family_custody_support: {
    fact_gap_probing: [
      q("fm-children", "未成年子女的人數與年齡？目前主要和誰同住？", "facts", { favors: "neutral" }),
      q("fm-care", "過去主要由誰照顧子女？照顧的情形如何？", "facts", { favors: "neutral" }),
      q("fm-support", "目前扶養費如何分擔？對方是否有支付？", "facts", { favors: "neutral" }),
      q("fm-status", "雙方目前的婚姻或同居狀態如何？是否已有法院程序？", "facts", { favors: "neutral" }),
    ],
    evidence_collection: [
      q("fm-ev-care", "是否有能說明照顧情形的資料（例如就學、就醫紀錄）？", "evidence"),
      q("fm-ev-income", "是否有雙方收入或子女支出的資料？", "evidence"),
      q("fm-ev-comm", "是否有與對方溝通或協議的紀錄？", "evidence"),
    ],
  },
};

export const INTERVIEW_CASE_CATEGORIES = Object.freeze(Object.keys(CATEGORY_QUESTIONS));

export const CASE_CATEGORY_LABELS = Object.freeze({
  civil_contract: "民事契約",
  tort_damages: "侵權損害",
  criminal_complaint_defense: "刑事告訴／辯護",
  labor_dispute: "勞動爭議",
  family_custody_support: "家事監護／扶養",
});

const TIMELINE_QUESTIONS = (category) => [
  q("tl-event-date", "事情發生（或關鍵事件）的日期是哪一天？", "timeline", { date_key: "event_date" }),
  q("tl-sequence", "請依時間先後列出重要事件及日期。", "timeline", { date_key: "sequence" }),
  q("tl-undated", "先前說明的事件中，哪些可以補充確切日期？", "timeline", { date_key: "undated_facts" }),
  ...(category === "criminal_complaint_defense" ? [q("tl-report-date", "報案或收到通知的日期是哪一天？", "timeline", { date_key: "report_date" })] : []),
];

const ADVERSE_QUESTIONS = (category) => [
  q("ad-opponent", "對方對這件事的說法是什麼？對方可能提出哪些對您不利的主張？", "adverse_facts"),
  q("ad-weakness", "您自己是否有做錯、延遲或沒有履行的地方？", "adverse_facts"),
  q("ad-unfavorable-docs", "是否有對您不利的文件、訊息或證人說法？", "adverse_facts"),
  ...(category === "family_custody_support" ? [q("ad-family", "對方是否曾主張您照顧子女有不足之處？", "adverse_facts")] : []),
];

function clone(v) { return JSON.parse(JSON.stringify(v)); }
function freeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); }
  return o;
}
const txt = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : []);

export function normalizeCaseCategory(category) {
  const c = txt(category).toLowerCase();
  return INTERVIEW_CASE_CATEGORIES.includes(c) ? c : null;
}

function questionsForStage(stage, category) {
  const cat = category && CATEGORY_QUESTIONS[category] ? category : "civil_contract";
  if (stage === "initial_intake") {
    return category ? COMMON_INTAKE.filter((x) => x.question_id !== "in-story") : [q("in-category", "這個案件主要屬於哪一類（民事契約、侵權損害、刑事告訴／辯護、勞動爭議、家事監護／扶養）？", "case", { field: "case_category" }), ...COMMON_INTAKE];
  }
  if (stage === "fact_gap_probing") return CATEGORY_QUESTIONS[cat].fact_gap_probing;
  if (stage === "evidence_collection") return CATEGORY_QUESTIONS[cat].evidence_collection;
  if (stage === "timeline_verification") return TIMELINE_QUESTIONS(cat);
  if (stage === "adverse_fact_check") return ADVERSE_QUESTIONS(cat);
  return [];
}

function pendingForStage(session) {
  const answered = new Set(session.answered_question_ids);
  return questionsForStage(session.stage, session.case_category).filter((x) => !answered.has(x.question_id));
}

/** 選出本輪問題：最多 3 題；仍有多個缺漏時至少回 2 題。 */
function selectQuestions(pending) {
  if (!pending.length) return [];
  return pending.slice(0, MAX_QUESTIONS_PER_TURN).map((x) => ({ ...x }));
}

function nextStage(stage) {
  const i = INTERVIEW_STAGES.indexOf(stage);
  return INTERVIEW_STAGES[Math.min(i + 1, INTERVIEW_STAGES.length - 1)];
}

function emptyCase(input) {
  const c = input && typeof input === "object" ? clone(input) : {};
  c.facts = list(c.facts);
  c.evidence = list(c.evidence);
  c.timeline = list(c.timeline);
  c.adverse_facts = list(c.adverse_facts);
  return c;
}

function prepareTurn(session) {
  // 自動跳過已無缺漏的階段，但不能跳過 adverse_fact_check。
  let s = session;
  let guard = 0;
  while (s.stage !== "ready_for_reasoning" && pendingForStage(s).length === 0 && guard < 10) {
    guard += 1;
    if (s.stage === "adverse_fact_check" && !s.adverse_fact_check_completed) {
      s = { ...s, adverse_fact_check_completed: true };
    }
    const ns = nextStage(s.stage);
    if (ns === "ready_for_reasoning" && !s.adverse_fact_check_completed) {
      s = { ...s, stage: "adverse_fact_check" };
      break;
    }
    s = { ...s, stage: ns, stage_history: [...s.stage_history, ns] };
  }
  const questions = selectQuestions(pendingForStage(s));
  return { ...s, current_questions: questions, max_questions_per_turn: MAX_QUESTIONS_PER_TURN };
}

/**
 * 建立訪談 session。
 * @param {object} [init] { session_id, case_id, case_category, initial_statement, case }
 */
export function createInterviewSession(init = {}) {
  const category = normalizeCaseCategory(init.case_category || (init.case && init.case.case_category));
  const caseData = emptyCase(init.case);
  if (txt(init.initial_statement) && !txt(caseData.case_summary)) caseData.case_summary = txt(init.initial_statement);
  if (txt(init.initial_statement)) {
    caseData.facts.push({ id: "iv-initial", statement: txt(init.initial_statement), favors: "neutral", source: "interview_initial_statement" });
  }
  const session = {
    session_version: "intake-interview-v1",
    session_id: txt(init.session_id) || "interview-" + (txt(init.case_id) || txt(caseData.case_id) || "new"),
    case_id: txt(init.case_id) || txt(caseData.case_id) || null,
    case_category: category,
    case_category_label: category ? CASE_CATEGORY_LABELS[category] : null,
    stage: "initial_intake",
    stage_history: ["initial_intake"],
    turn: 0,
    answered_question_ids: [],
    skipped_question_ids: [],
    answers: [],
    adverse_fact_check_completed: false,
    current_questions: [],
    max_questions_per_turn: MAX_QUESTIONS_PER_TURN,
    case: caseData,
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    requires_human_review: true,
  };
  return freeze(prepareTurn(session));
}

function writeBack(caseData, question, answer, category) {
  const text = txt(answer.answer ?? answer.text ?? answer.value);
  const date = txt(answer.date) || null;
  if (!text && !date) return;
  if (question.target === "case") {
    if (question.field === "goals") caseData.goals = [...list(caseData.goals), text];
    else if (question.field === "client_role") caseData.client_role_description = text;
    else caseData[question.field || "notes"] = text;
    return;
  }
  if (question.target === "evidence") {
    caseData.evidence.push({ id: "iv-ev-" + question.question_id, description: text, source: "interview", available: answer.available !== false, verification_status: "NOT VERIFIED" });
    return;
  }
  if (question.target === "adverse_facts") {
    const none = /^(沒有|無|否|none|no)[。.!！]?$/i.test(text);
    caseData.adverse_facts.push({
      adverse_id: "iv-adv-" + question.question_id,
      kind: "unfavorable_fact",
      description: text,
      basis: "client_statement",
      none_reported: none,
      severity: "medium",
      verification_status: "NOT VERIFIED",
    });
    if (!none) caseData.facts.push({ id: "iv-fact-" + question.question_id, statement: text, favors: "opponent", disputed: true, source: "interview_adverse_fact_check", ...(date ? { date } : {}) });
    return;
  }
  if (question.target === "timeline") {
    caseData.timeline.push({ timeline_id: "iv-tl-" + question.question_id, date_key: question.date_key || null, date, description: text || date, source: "interview" });
    if (date && question.date_key && question.date_key !== "sequence" && question.date_key !== "undated_facts") {
      caseData.key_dates = { ...(caseData.key_dates || {}), [question.date_key]: date };
    }
    return;
  }
  caseData.facts.push({ id: "iv-fact-" + question.question_id, statement: text, favors: answer.favors || question.favors || "neutral", source: "interview", ...(date ? { date } : {}) });
  if (date) caseData.timeline.push({ timeline_id: "iv-tl-" + question.question_id, date, description: text, source: "interview" });
}

/**
 * 推進一輪訪談。不會修改傳入的 session。
 * @param {object} session
 * @param {Array|object} answers [{ question_id, answer, date?, skip? }] 或 { question_id: answer }
 * @param {object} [opts] { case_category }
 */
export function advanceInterviewTurn(session, answers = [], opts = {}) {
  if (!session || typeof session !== "object") throw new TypeError("session 必須是物件");
  const s = clone(session);
  const arr = Array.isArray(answers)
    ? answers
    : answers && typeof answers === "object"
      ? Object.entries(answers).map(([question_id, answer]) => (answer && typeof answer === "object" ? { question_id, ...answer } : { question_id, answer }))
      : [];
  if (!s.case_category && opts.case_category) {
    const c = normalizeCaseCategory(opts.case_category);
    if (c) { s.case_category = c; s.case_category_label = CASE_CATEGORY_LABELS[c]; }
  }
  const allQuestions = new Map();
  for (const st of INTERVIEW_STAGES) for (const x of questionsForStage(st, s.case_category)) allQuestions.set(x.question_id, x);
  for (const x of questionsForStage("initial_intake", null)) allQuestions.set(x.question_id, x);

  for (const a of arr) {
    if (!a || typeof a !== "object") continue;
    const qid = txt(a.question_id);
    const question = allQuestions.get(qid);
    if (!question) continue;
    if (qid === "in-category" && !s.case_category) {
      const c = normalizeCaseCategory(a.answer) || Object.entries(CASE_CATEGORY_LABELS).find(([, label]) => txt(a.answer).includes(label))?.[0] || null;
      if (c) { s.case_category = c; s.case_category_label = CASE_CATEGORY_LABELS[c]; }
    }
    if (a.skip === true) {
      if (!s.skipped_question_ids.includes(qid)) s.skipped_question_ids.push(qid);
    } else {
      writeBack(s.case, question, a, s.case_category);
    }
    if (!s.answered_question_ids.includes(qid)) s.answered_question_ids.push(qid);
    s.answers.push({ question_id: qid, stage: s.stage, answer: txt(a.answer), date: txt(a.date) || null, skipped: a.skip === true });
  }
  s.turn += 1;
  return freeze(prepareTurn(s));
}

export function getInterviewSummary(session) {
  const s = session || {};
  const c = s.case || {};
  return freeze({
    session_id: s.session_id ?? null,
    case_id: s.case_id ?? null,
    case_category: s.case_category ?? null,
    case_category_label: s.case_category_label ?? null,
    stage: s.stage ?? null,
    stage_history: [...list(s.stage_history)],
    turn: s.turn ?? 0,
    ready_for_reasoning: s.stage === "ready_for_reasoning" && s.adverse_fact_check_completed === true,
    adverse_fact_check_completed: s.adverse_fact_check_completed === true,
    current_questions: clone(list(s.current_questions)),
    max_questions_per_turn: MAX_QUESTIONS_PER_TURN,
    answered_question_ids: [...list(s.answered_question_ids)],
    skipped_question_ids: [...list(s.skipped_question_ids)],
    counts: { facts: list(c.facts).length, timeline: list(c.timeline).length, evidence: list(c.evidence).length, adverse_facts: list(c.adverse_facts).length },
    case: clone(c),
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    requires_human_review: true,
  });
}

/**
 * 由案件輸入推導訪談狀態（供引擎 03、Master Brain、intake 路由使用，不保存任何狀態）。
 * 輸入 interview_session（前一輪 session）與 interview_answers 時推進一輪；否則建立新 session。
 */
export function deriveInterviewState(input = {}, answersOverride) {
  const prior = input.interview_session && typeof input.interview_session === "object" ? input.interview_session : null;
  const answers = answersOverride !== undefined ? answersOverride : input.interview_answers;
  let session;
  if (prior && INTERVIEW_STAGES.includes(prior.stage)) {
    session = answers !== undefined ? advanceInterviewTurn(prior, answers, { case_category: input.case_category }) : prior;
  } else {
    session = createInterviewSession({ case_id: input.case_id, case_category: input.case_category, initial_statement: input.case_summary, case: input.case && typeof input.case === "object" ? input.case : pickCase(input) });
    if (answers !== undefined) session = advanceInterviewTurn(session, answers);
  }
  return { session, summary: getInterviewSummary(session) };
}

function pickCase(input) {
  const out = {};
  for (const k of ["case_id", "case_summary", "facts", "evidence", "goals", "client_role", "key_dates"]) if (input[k] !== undefined) out[k] = input[k];
  return out;
}
