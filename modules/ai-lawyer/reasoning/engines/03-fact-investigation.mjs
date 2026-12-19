/** 03 案件事實調查及訪談引擎：整理時間軸、爭執事實、缺漏資訊，並產生訪談追問。 */
import { defineEngine } from "./_define.mjs";
import { list, txt } from "../core/engine-kit.mjs";
import { deriveInterviewState } from "../interview/intake-interview-machine.mjs";

const engine = await defineEngine({
  engineId: "03-fact-investigation",
  name: "03 案件事實調查及訪談引擎",
  description: "依輸入整理事實時間軸、有爭執的事實與尚待查明的資訊，並針對缺漏產生對當事人的訪談追問。",
  analyze(input, h) {
    const facts = list(input.facts);
    const timeline = facts
      .map((f, i) => ({ fact_id: txt(f.id) || "fact-" + (i + 1), date: txt(f.date) || null, statement: txt(f.statement), favors: f.favors || "neutral" }))
      .sort((a, b) => (a.date && b.date ? a.date.localeCompare(b.date) : a.date ? -1 : b.date ? 1 : 0));
    const disputed = timeline.filter((t) => facts.find((f, i) => (txt(f.id) || "fact-" + (i + 1)) === t.fact_id && f.disputed));
    const missing = [];
    const questions = [];
    const q = (id, question, reason) => questions.push({ question_id: id, question, reason, trigger: "missing_or_unclear_fact" });
    if (!facts.length) { missing.push("未提供具體事實"); q("iq-facts", "請依時間順序說明事情經過，包含發生日期與地點。", "未提供具體事實"); }
    if (facts.some((f) => !txt(f.date))) { missing.push("部分事實缺少日期，時間軸不完整"); q("iq-dates", "請補充各項事件發生的日期。", "部分事實缺少日期"); }
    if (!txt(input.client_role)) { missing.push("未指定當事人在程序中的地位"); q("iq-role", "您在這個案件中是請求的一方、被請求的一方，或其他身分？", "未指定程序地位"); }
    if (!list(input.evidence).length) { missing.push("未提供證據"); q("iq-evidence", "目前手上有哪些文件、訊息、照片或其他可以證明的資料？", "未提供證據"); }
    const kd = input.key_dates || {};
    if (!txt(kd.event_date)) q("iq-event-date", "關鍵事件（例如簽約、發生損害或收到通知）是哪一天？", "缺少關鍵事件日期，影響法規版本與時效判斷");
    if (!txt(kd.knowledge_date)) q("iq-knowledge-date", "您是什麼時候知道這件事或知道對方是誰的？", "缺少知悉日期，可能影響時效起算");
    if (disputed.length) q("iq-disputed", "對方對哪些事實有不同說法？您有什麼資料可以說明？", "存在有爭執的事實");
    const answered = new Set(list(input.interview_answers).map((a) => txt(a && a.question_id)).filter(Boolean));
    h.trace.add("build_timeline", "整理事實 " + timeline.length + " 項，其中有爭執 " + disputed.length + " 項。");
    h.trace.add("identify_missing", "缺漏資訊 " + missing.length + " 項。");
    h.trace.add("interview_questions", "產生訪談追問 " + questions.length + " 題。");
    return {
      output: {
        timeline,
        disputed_facts: disputed,
        missing_information: missing,
        parties: { client_role: txt(input.client_role) || "unknown" },
        case_summary: txt(input.case_summary),
        interview_questions: questions.map((x) => ({ ...x, answered: answered.has(x.question_id) })),
        // Wave 5：多輪主動訪談狀態（由輸入的 interview_session / interview_answers 推導，不保存狀態）。
        interview_state: (() => { const { summary } = deriveInterviewState(input); return summary; })(),
        // Wave 9：Master Brain 比對到臺灣爭點分類時，附上爭點樹與依必備證據清單產生的追問。
        ...(input.issue_taxonomy_context ? { issue_taxonomy: (() => {
          const t = input.issue_taxonomy_context;
          const evText = list(input.evidence).map((e) => txt(e && e.description)).join("\n");
          const gaps = list(t.required_evidence_checklist).filter((e) => !evText.includes(txt(e.label).slice(0, 4)));
          return {
            case_type_id: t.case_type_id,
            label: t.label,
            issue_tree: t.issue_tree,
            evidence_checklist_gaps: gaps.map((e) => e.label),
            follow_up_prompts: gaps.slice(0, 5).map((e, i) => ({ prompt_id: "tx-03-" + (i + 1), question: "是否有「" + e.label + "」可以提供？", source: "issue_taxonomy_required_evidence_checklist" })),
            verification_status: "REQUIRES REVIEW",
          };
        })() } : {}),
      },
      uncertainties: missing.map((m, i) => ({ uncertainty_id: "03-u-missing-" + (i + 1), kind: "missing_fact", description: m, severity: "medium" })),
    };
  },
});
export const { engineId, name, description, inputSchema, outputSchema, run } = engine;
