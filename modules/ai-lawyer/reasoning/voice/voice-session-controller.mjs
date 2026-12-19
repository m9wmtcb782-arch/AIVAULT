/**
 * Wave 6：voice-session 純邏輯控制器與即時插話（barge-in）。
 *
 * - 純函式、不可變狀態、零網路；不呼叫任何語音辨識或 TTS 服務，只整理文字。
 * - 狀態：idle、listening、speaking、interrupted、closed。
 * - 語音轉寫文字直接送入多輪訪談狀態機，讓事實、時間軸、證據與強制不利事實檢查在語音輪次間同步。
 * - 朗讀回覆一律附非持牌律師語音聲明，execution_status 為 RULE_ONLY / STRUCTURAL_OFFLINE，
 *   ai_reasoning_performed: false、requires_human_review: true、external_calls: 0。
 */
import { createInterviewSession, advanceInterviewTurn, getInterviewSummary } from "../interview/intake-interview-machine.mjs";
import { NOT_LICENSED_ATTORNEY_DISCLAIMER } from "../core/guardrails.mjs";

export const VOICE_SESSION_STATES = Object.freeze(["idle", "listening", "speaking", "interrupted", "closed"]);

export const SPOKEN_NON_ATTORNEY_DISCLAIMER =
  "提醒您，這是 AI 輔助整理的內容，並非持牌律師提供的法律意見，正式使用前請由專業人員覆核。";

const txt = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : []);
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function freeze(o) {
  if (o && typeof o === "object" && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(freeze); }
  return o;
}

function voiceMeta(extra = {}) {
  return {
    execution_status: "RULE_ONLY",
    ai_reasoning_performed: false,
    requires_human_review: true,
    external_calls: 0,
    spoken_disclaimer: SPOKEN_NON_ATTORNEY_DISCLAIMER,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    ...extra,
  };
}

/** 將文字切成適合朗讀的短句段落。 */
export function segmentForSpeech(text, maxLen = 60) {
  const s = txt(text);
  if (!s) return [];
  const sentences = s.match(/[^。！？!?\n]+[。！？!?]?/g) || [s];
  const out = [];
  for (const sentence of sentences) {
    let rest = sentence.trim();
    while (rest.length > maxLen) {
      let cut = Math.max(rest.lastIndexOf("，", maxLen), rest.lastIndexOf("、", maxLen), rest.lastIndexOf(",", maxLen));
      if (cut <= 0) cut = maxLen - 1;
      out.push(rest.slice(0, cut + 1).trim());
      rest = rest.slice(cut + 1).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/** 產生朗讀回覆：內容段落 + 結尾的非持牌律師語音聲明。 */
export function formatSpokenReply(text) {
  const body = segmentForSpeech(text);
  const segments = [...body, ...segmentForSpeech(SPOKEN_NON_ATTORNEY_DISCLAIMER)].map((t, i) => ({ segment_index: i, text: t, is_disclaimer: i >= body.length }));
  return {
    tts_text: segments.map((s) => s.text).join(""),
    tts_segments: segments,
    content_segment_count: body.length,
    tts_target: "browser_web_speech_api_or_local_free_tts",
    ...voiceMeta(),
  };
}

function replyForInterview(interview) {
  const summary = getInterviewSummary(interview);
  if (summary.ready_for_reasoning) return "訪談資料已整理完成，接下來會進入案件分析，分析結果仍需要人工覆核。";
  const qs = summary.current_questions.map((q) => q.question).slice(0, 3);
  if (!qs.length) return "已收到您的說明。";
  return "已收到。想再確認：" + qs.join(" ");
}

/**
 * 建立語音 session（狀態 listening）。
 * @param {object} [init] { session_id, case_id, case_category, interview_session }
 */
export function createVoiceSession(init = {}) {
  const interview = init.interview_session && typeof init.interview_session === "object"
    ? clone(init.interview_session)
    : createInterviewSession({ case_id: init.case_id, case_category: init.case_category, initial_statement: init.initial_statement });
  const session = {
    voice_session_version: "voice-session-v1",
    session_id: txt(init.session_id) || "voice-" + (txt(init.case_id) || "new"),
    case_id: txt(init.case_id) || null,
    state: "listening",
    state_history: ["idle", "listening"],
    turn: 0,
    transcript_history: [],
    active_reply: null,
    last_reply: null,
    interruption_history: [],
    interview_session: interview,
    ...voiceMeta(),
  };
  return freeze(session);
}

function closedError(session) {
  return freeze({ ...clone(session), last_error: { code: "VOICE_SESSION_CLOSED", message: "語音 session 已結束" } });
}

/**
 * 處理一段語音轉寫文字：送入訪談狀態機，產生朗讀回覆，狀態轉為 speaking。
 * @param {object} session
 * @param {string|object} transcript 文字或 { transcript, answers }（answers 可直接指定訪談題目回答）
 */
export function processVoiceTranscript(session, transcript) {
  if (!session || typeof session !== "object") throw new TypeError("session 必須是物件");
  if (session.state === "closed") return closedError(session);
  const s = clone(session);
  const text = typeof transcript === "string" ? txt(transcript) : txt(transcript && (transcript.transcript ?? transcript.text));
  const explicitAnswers = transcript && typeof transcript === "object" ? transcript.answers : undefined;
  if (!text && explicitAnswers === undefined) {
    return freeze({ ...s, last_error: { code: "EMPTY_TRANSCRIPT", message: "沒有可用的轉寫文字" } });
  }
  let interview = s.interview_session;
  if (explicitAnswers !== undefined) {
    interview = advanceInterviewTurn(interview, explicitAnswers);
  } else if (list(interview.current_questions).length) {
    // 將這段語音回答套用到目前第一個待回答的訪談問題。
    const target = interview.current_questions[0];
    const dateMatch = text.match(/\d{4}-\d{2}-\d{2}/);
    interview = advanceInterviewTurn(interview, [{ question_id: target.question_id, answer: text, ...(dateMatch ? { date: dateMatch[0] } : {}) }]);
  }
  const reply = formatSpokenReply(replyForInterview(interview));
  s.turn += 1;
  s.transcript_history.push({ turn: s.turn, transcript: text, answered_question_id: explicitAnswers === undefined && list(s.interview_session.current_questions).length ? s.interview_session.current_questions[0].question_id : null, after_interruption: s.state === "interrupted" });
  s.interview_session = interview;
  s.active_reply = { reply_id: "reply-" + s.turn, ...reply, spoken_until: { char_offset: 0, segment_index: 0 } };
  s.last_reply = s.active_reply;
  s.state = "speaking";
  s.state_history.push("speaking");
  s.last_error = null;
  return freeze(s);
}

/**
 * 使用者在系統朗讀時插話。
 * @param {object} session
 * @param {object} [info] { char_offset } 或 { segment_index }；可附 transcript 作為插話內容
 */
export function handleVoiceBargeIn(session, info = {}) {
  if (!session || typeof session !== "object") throw new TypeError("session 必須是物件");
  if (session.state === "closed") return closedError(session);
  const s = clone(session);
  if (s.state !== "speaking" || !s.active_reply) {
    return freeze({ ...s, last_error: { code: "NOT_SPEAKING", message: "目前沒有正在朗讀的回覆，無法插話" } });
  }
  const reply = s.active_reply;
  const full = reply.tts_text;
  const segments = reply.tts_segments;
  let offset;
  let segIndex;
  if (Number.isInteger(info.segment_index)) {
    segIndex = Math.max(0, Math.min(info.segment_index, segments.length));
    offset = segments.slice(0, segIndex).reduce((n, x) => n + x.text.length, 0);
  } else {
    const raw = Number.isInteger(info.char_offset) ? info.char_offset : 0;
    offset = Math.max(0, Math.min(raw, full.length));
    segIndex = 0;
    let acc = 0;
    for (const seg of segments) {
      if (acc + seg.text.length <= offset) { acc += seg.text.length; segIndex += 1; } else break;
    }
  }
  const record = {
    interruption_id: "int-" + (s.interruption_history.length + 1),
    reply_id: reply.reply_id,
    turn: s.turn,
    char_offset: offset,
    segment_index: segIndex,
    spoken_text: full.slice(0, offset),
    unspoken_text: full.slice(offset),
    user_utterance: txt(info.transcript) || null,
    from_state: "speaking",
    to_state: "interrupted",
  };
  s.interruption_history.push(record);
  s.active_reply = null;
  s.state = "interrupted";
  s.state_history.push("interrupted", "listening");
  s.last_interruption = record;
  s.last_error = null;
  const frozen = freeze(s);
  if (txt(info.transcript)) return processVoiceTranscript(frozen, info.transcript);
  return frozen;
}

export function closeVoiceSession(session) {
  if (!session || typeof session !== "object") throw new TypeError("session 必須是物件");
  const s = clone(session);
  if (s.state !== "closed") {
    s.state = "closed";
    s.state_history.push("closed");
    s.active_reply = null;
  }
  return freeze(s);
}

/** 朗讀完成（前端回報）時回到 listening。 */
export function markVoiceReplyFinished(session) {
  const s = clone(session);
  if (s.state === "speaking") {
    s.state = "listening";
    s.state_history.push("listening");
    s.active_reply = null;
  }
  return freeze(s);
}

export function getVoiceSessionSummary(session) {
  const s = session || {};
  const interview = s.interview_session ? getInterviewSummary(s.interview_session) : null;
  return freeze({
    session_id: s.session_id ?? null,
    case_id: s.case_id ?? null,
    state: s.state ?? null,
    state_history: [...list(s.state_history)],
    turn: s.turn ?? 0,
    transcript_count: list(s.transcript_history).length,
    interruption_count: list(s.interruption_history).length,
    interruption_history: clone(list(s.interruption_history)),
    last_reply: clone(s.last_reply ?? null),
    interview_stage: interview ? interview.stage : null,
    interview_ready_for_reasoning: interview ? interview.ready_for_reasoning : false,
    adverse_fact_check_completed: interview ? interview.adverse_fact_check_completed : false,
    interview_counts: interview ? interview.counts : null,
    next_questions: interview ? interview.current_questions : [],
    ...voiceMeta(),
  });
}
