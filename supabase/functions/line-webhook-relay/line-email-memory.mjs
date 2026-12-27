// LINE 聊天信箱記憶 + 只有明確要求回信時才建立待回信建檔。
// 尚未部署：NOT VERIFIED。paid_fallback: false。

export const PAID_FALLBACK = false;
export const LINE_INTAKE_SOURCE_CHANNEL = "line_aivault";

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}|0\d{1,2}[-\s]?\d{3,4}[-\s]?\d{3,4}/;
const NAME_RE = /(?:我叫|我是|敝姓|本人是)\s*([\u4e00-\u9fffA-Za-z·]{1,20})/;

const REPLY_REQUEST_RE = /(回信|回覆|回覆我|請回|寄信|寄給我|發信|回我|reply|mail\s*給我|email\s*回|用\s*e-?mail|寄\s*e-?mail|信箱回|\bmail\b|\bemail\b|\be-mail\b)/i;

export function extractEmails(text) {
  const s = typeof text === "string" ? text : "";
  return (s.match(EMAIL_RE) || []).map((e) => e.replace(/[.,;:!?]+$/, "").toLowerCase());
}

export function stripEmails(text) {
  return (typeof text === "string" ? text : "").replace(EMAIL_RE, " ");
}

export function isValidEmail(value) {
  const s = typeof value === "string" ? value.trim() : "";
  return s.length > 3 && s.length <= 254 && /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(s);
}

// 先移除信箱地址，再判斷是否明確要求回信，避免 alice@gmail.com 被當成要求。
export function detectReplyRequest(text) {
  return REPLY_REQUEST_RE.test(stripEmails(text));
}

export function extractPhone(text) {
  const m = stripEmails(text).match(PHONE_RE);
  return m ? m[0].replace(/\s+/g, "").slice(0, 40) : "";
}

export function extractName(text) {
  const m = stripEmails(text).match(NAME_RE);
  if (!m) return "";
  return m[1].replace(/(的|，|,|。).*$/, "").slice(0, 20);
}

export function buildLineEmailNote({ remembered, queued, replyRequested, emailAvailable, memoryFailed, intakeFailed }) {
  const lines = [];
  if (remembered) lines.push("已記住您提供的聯絡信箱。");
  else if (memoryFailed) lines.push("您提供的聯絡信箱目前無法儲存，請稍後再提供一次。");
  if (queued) lines.push("已將您的需求排入暗星信箱回覆清單，尚未寄出，會由本人確認後以信箱回覆。");
  else if (replyRequested && !emailAvailable) lines.push("您希望以信箱回覆，但目前還沒有您的聯絡信箱，請提供 Email。");
  else if (replyRequested && intakeFailed) lines.push("您要求的信箱回覆目前無法排入清單，請稍後再試。");
  return lines.join("\n");
}

/**
 * 處理單一 LINE 文字事件的信箱記憶。
 * 回傳 { note, remembered, queued, intakeCreated }。任何儲存失敗都不會丟出例外。
 */
export async function processLineEmailMemory({ text, lineUserId, messageId, ownerUserId, intakeRepo, memoryRepo } = {}) {
  const result = { note: "", remembered: false, queued: false, intakeCreated: false, paid_fallback: false };
  const userId = typeof lineUserId === "string" ? lineUserId.trim() : "";
  if (!userId) return result;
  const emails = extractEmails(text).filter(isValidEmail);
  const emailInMessage = emails[0] || "";
  const phone = extractPhone(text);
  const name = extractName(text);
  const replyRequested = detectReplyRequest(text);
  const mem = memoryRepo || intakeRepo;

  let memoryFailed = false;
  if (emailInMessage && mem && typeof mem.upsertLineUserEmailMemory === "function") {
    try {
      const up = await mem.upsertLineUserEmailMemory({ ownerUserId, lineUserId: userId, callerEmail: emailInMessage, callerName: name, callerPhone: phone });
      result.remembered = Boolean(up && up.ok);
      memoryFailed = !result.remembered;
    } catch {
      memoryFailed = true;
    }
  }

  let emailAvailable = emailInMessage;
  let rememberedRow = null;
  if (replyRequested && mem && typeof mem.getLineUserEmailMemory === "function") {
    try {
      rememberedRow = await mem.getLineUserEmailMemory({ ownerUserId, lineUserId: userId });
    } catch {
      rememberedRow = null;
    }
    if (!emailAvailable && rememberedRow && isValidEmail(rememberedRow.callerEmail)) emailAvailable = rememberedRow.callerEmail.toLowerCase();
  }

  let intakeFailed = false;
  if (replyRequested && emailAvailable && intakeRepo && typeof intakeRepo.createIntake === "function") {
    const safeMsgId = typeof messageId === "string" && /^[A-Za-z0-9_.:-]+$/.test(messageId) ? messageId : String(Date.now());
    const record = {
      sourceCallId: "line-" + safeMsgId,
      sourceChannel: LINE_INTAKE_SOURCE_CHANNEL,
      replyPreference: "email",
      emailReplyStatus: "pending_darkstar",
      replyMode: "email_only",
      lineUserId: userId,
      callerEmail: emailAvailable,
      callerName: name || (rememberedRow && rememberedRow.callerName) || "",
      callerPhone: phone || (rememberedRow && rememberedRow.callerPhone) || "",
      message: typeof text === "string" ? text.trim().slice(0, 4000) : "",
      needs: "",
      issueToResolve: "",
      category: "personal",
    };
    try {
      const saved = await intakeRepo.createIntake(record);
      if (saved && saved.ok !== false) {
        result.intakeCreated = true;
        result.queued = true;
      } else intakeFailed = true;
    } catch {
      intakeFailed = true;
    }
  }

  result.note = buildLineEmailNote({
    remembered: result.remembered,
    queued: result.queued,
    replyRequested,
    emailAvailable: Boolean(emailAvailable),
    memoryFailed,
    intakeFailed,
  });
  return result;
}
