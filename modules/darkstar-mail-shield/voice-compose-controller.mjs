// Local, rule-based multi-turn mail composition. Never sends email.
import { createComposePreviewDraft, confirmComposeSend } from "./classifier-engine.mjs";
import { isValidContactEmail } from "./contacts-store.mjs";

export const paid_fallback = false;
export const FINAL_STATUS = "已定案待真實寄信通道送出";

const CONFIRMATIONS = new Set([
  "好就這樣寫", "拍板定案", "確認寄出", "就這樣寄出",
  "好就這樣寄出", "好拍板定案", "確認定案",
]);

function envWindow() {
  return globalThis.window || globalThis;
}

export function isSpeechRecognitionSupported() {
  const w = envWindow();
  return Boolean(w && (w.SpeechRecognition || w.webkitSpeechRecognition));
}

export function createSpeechRecognizer(options = {}) {
  const { lang = "zh-TW", onResult, onError, onEnd, onInterim } = options || {};
  const w = envWindow();
  const Recognition = w && (w.SpeechRecognition || w.webkitSpeechRecognition);
  if (!Recognition) {
    return {
      supported: false,
      start() {
        if (typeof onError === "function") onError("unsupported");
        return false;
      },
      stop() {},
      abort() {},
    };
  }
  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;
  recognition.onresult = (event) => {
    let finalText = "";
    let interim = "";
    for (let i = event.resultIndex || 0; i < event.results.length; i += 1) {
      const result = event.results[i];
      const text = result?.[0]?.transcript || "";
      if (result.isFinal) finalText += text;
      else interim += text;
    }
    if (interim && typeof onInterim === "function") onInterim(interim);
    if (finalText.trim() && typeof onResult === "function") onResult(finalText.trim());
  };
  recognition.onerror = (event) => {
    if (typeof onError === "function") onError(event?.error || "recognition_error");
  };
  recognition.onend = () => {
    if (typeof onEnd === "function") onEnd();
  };
  return {
    supported: true,
    start() {
      try {
        recognition.start();
        return true;
      } catch {
        if (typeof onError === "function") onError("start_failed");
        return false;
      }
    },
    stop() { try { recognition.stop(); } catch { /* Already stopped. */ } },
    abort() { try { recognition.abort(); } catch { /* Already stopped. */ } },
  };
}

export function isSpeechSynthesisSupported() {
  const w = envWindow();
  return Boolean(w && w.speechSynthesis && (w.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance));
}

export function stopSpeaking() {
  if (!isSpeechSynthesisSupported()) return false;
  try {
    envWindow().speechSynthesis.cancel();
    return true;
  } catch {
    return false;
  }
}

export function speakZhTw(text, options = {}) {
  const { muted = false, rate = 1 } = options || {};
  if (muted) {
    stopSpeaking();
    return false;
  }
  if (!isSpeechSynthesisSupported() || !String(text ?? "").trim()) return false;
  try {
    const w = envWindow();
    const Utterance = w.SpeechSynthesisUtterance || globalThis.SpeechSynthesisUtterance;
    w.speechSynthesis.cancel();
    const utterance = new Utterance(String(text));
    utterance.lang = "zh-TW";
    utterance.rate = Number.isFinite(rate) ? Math.max(0.5, Math.min(2, rate)) : 1;
    const voices = typeof w.speechSynthesis.getVoices === "function" ? w.speechSynthesis.getVoices() : [];
    const voice = voices.find((v) => String(v.lang).toLowerCase() === "zh-tw") ||
      voices.find((v) => /^zh/i.test(String(v.lang)));
    if (voice) utterance.voice = voice;
    w.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

function norm(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function clone(session) {
  return structuredClone(session);
}

function recipientOf(contact) {
  return { name: contact.name, role_company: contact.role_company, email: contact.email };
}

function describe(contact) {
  return contact.name + "（" + contact.role_company + "）";
}

function companyParts(contact) {
  return String(contact.role_company || "")
    .split(/[\s/／、,，|｜·・()（）-]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

const TITLES = ["總經理", "副總", "經理", "主任", "董事長", "董事", "老師", "教授", "醫師", "醫生", "律師", "先生", "小姐", "女士", "主管", "課長", "工程師", "專員", "會計", "校長", "同學"];

function titleAliases(contact) {
  const name = String(contact.name || "");
  const surname = Array.from(name)[0] || "";
  const aliases = [];
  if (!surname) return aliases;
  const role = String(contact.role_company || "");
  for (const title of TITLES) {
    if (role.includes(title) || name.includes(title)) aliases.push(surname + title);
  }
  // A surname followed by a common form of address can refer to several people.
  if (/^[\u3400-\u9fff]$/.test(surname)) {
    for (const title of ["先生", "小姐", "女士", "經理", "老師"]) {
      if (!aliases.includes(surname + title)) aliases.push(surname + title);
    }
  }
  return aliases;
}

function findCandidates(contacts, recipientText) {
  const text = norm(recipientText);
  if (!text) return [];
  const scored = [];
  for (const contact of contacts) {
    const name = norm(contact.name);
    const role = norm(contact.role_company);
    const email = norm(contact.email);
    let score = 0;
    if (email && text.includes(email)) score = 1000;
    else if (name && text.includes(name)) score = 100 + name.length;
    else {
      const alias = titleAliases(contact).filter((a) => text.includes(norm(a))).sort((a, b) => b.length - a.length)[0];
      if (alias) {
        const title = alias.slice(Array.from(contact.name)[0].length);
        score = role.includes(norm(title)) || name.includes(norm(title)) ? 75 : 55;
      } else {
        const parts = companyParts(contact).map(norm);
        const company = parts.find((p) => p.length >= 2 && text.includes(p));
        if (role && text.includes(role)) score = 40;
        else if (company) score = 35;
        else if (text.length >= 2 && (name.includes(text) || role.includes(text) || email.includes(text))) score = 30;
        else {
          // Partial given name, e.g. 小明 for 王小明.
          const chars = Array.from(name);
          for (let i = 1; i < chars.length - 1; i += 1) {
            const part = chars.slice(i).join("");
            if (Array.from(part).length >= 2 && text.includes(part)) score = Math.max(score, 45);
          }
        }
      }
    }
    if (score > 0) {
      const companies = companyParts(contact).map(norm).filter((p) => p.length >= 2);
      const companyMatch = companies.some((p) => text.includes(p));
      scored.push({ contact, score, companyMatch });
    }
  }
  if (!scored.length) return [];

  // If the user names a company together with a person, narrow to that company.
  let pool = scored;
  if (scored.some((s) => s.companyMatch) && scored.some((s) => s.score >= 55)) {
    pool = scored.filter((s) => s.companyMatch || s.score >= 1000);
  }
  const best = Math.max(...pool.map((s) => s.score));
  // Keep all full-name matches when the same name is shared.
  let threshold = best;
  if (best >= 100 && best < 1000) threshold = 101;
  else if (best >= 55 && best < 100) threshold = best;
  pool = pool.filter((s) => s.score >= threshold);

  // A company alone may select its contacts, but an unknown named person at that company must not.
  if (best < 55) {
    pool = pool.filter((s) => {
      if (s.score === 30 || s.score === 45) return true;
      let rest = text;
      const parts = [norm(s.contact.role_company), ...companyParts(s.contact).map(norm)].sort((a, b) => b.length - a.length);
      for (const part of parts) if (part) rest = rest.split(part).join("");
      rest = rest.replace(/[\s的那邊位同事聯絡人]/g, "");
      return rest.length === 0;
    });
  }
  return pool.map((s) => s.contact);
}

function parseInitial(utterance) {
  let text = String(utterance).trim();
  text = text.replace(/^(?:暗星[，,\s]*)?(?:請幫我|麻煩幫我|幫我|請|我想要|我想|我要|麻煩)?\s*/, "");
  const reverse = text.match(/^(?:給|跟|向)\s*(.+?)(?:寫一封信|寫封信|寫信|寄一封信|寄封信|寄信|寄郵件|寫郵件)([\s\S]*)$/);
  if (reverse) {
    return { recipient: reverse[1].trim(), content: cleanContent(reverse[2]) };
  }
  const prefix = text.match(/^(?:寫一封信給|寫封信給|寫信給|寄一封信給|寄封信給|寄信給|寄給|寄封郵件給|寄郵件給|寫郵件給|發信給|傳信給|寫給|傳給|通知|收件者是|收件者[:：]?)\s*/);
  if (prefix) text = text.slice(prefix[0].length).trim();

  const email = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (email && email.index === 0) {
    return { recipient: email[0], content: cleanContent(text.slice(email[0].length)) };
  }
  const delimiter = /[，,。；;：:\n]|討論|告訴|告知|通知|詢問|邀請|關於|提到|表示|說明|說|談一下|談/;
  const match = text.match(delimiter);
  if (match && match.index > 0) {
    return {
      recipient: text.slice(0, match.index).trim(),
      content: cleanContent(text.slice(match.index)),
    };
  }
  return { recipient: text, content: "" };
}

function cleanContent(value) {
  return String(value ?? "")
    .replace(/^[\s，,。；;：:]+/, "")
    .replace(/^(?:告訴他|告訴她|告訴對方|告知他|告知她|跟他說|跟她說|說一下|說明|說|告知|告訴|提到|表示)[\s，,：:]*/, "")
    .trim();
}

function sentence(value) {
  const text = String(value ?? "").trim();
  if (!text) return "";
  return /[。！？!?；;]$/.test(text) ? text : text + "。";
}

function renderDraft(draft) {
  const name = draft.recipient.name;
  const points = draft.points.map(sentence);
  let body;
  if (draft.tone === "formal") {
    body = [name + " 您好：", "", "冒昧來信，想與您聯繫以下事項：", ...points, "", "若有任何需要補充之處，再麻煩您撥冗回覆。", "感謝您的時間與協助。", "", "敬祝 順心", "暗星"].join("\n");
  } else if (draft.tone === "concise") {
    body = [name + " 你好，", "", ...points, "", "謝謝！", "暗星"].join("\n");
  } else if (draft.tone === "casual") {
    body = [name + " 嗨，", "", ...points, "", "有空再跟我說喔，謝謝！", "暗星"].join("\n");
  } else {
    body = [name + " 您好：", "", ...points, "", "謝謝您。", "暗星"].join("\n");
  }
  return { ...draft, body };
}

function readback(draft) {
  return "收件者是 " + draft.recipient.name + "，" + draft.recipient.role_company +
    "，電子郵件 " + draft.recipient.email + "。主旨是「" + draft.subject +
    "」。內文：" + draft.body.replace(/\n+/g, " ") + " 請問還需要修改嗎？";
}

function reply(session, text) {
  const attachments = describeComposeAttachments(session.attachments);
  if (attachments && !text.includes(attachments)) text += " " + attachments;
  session.spoken_summary = text;
  session.transcript.push({ speaker: "darkstar", text });
  session.paid_fallback = false;
  return session;
}

function makeDraft(session, contact) {
  const content = session.pending?.content || "";
  const point = content || "想與您進一步聯繫。";
  const subject = Array.from(point.replace(/[。！？!?]+$/g, "")).slice(0, 40).join("");
  session.draft = renderDraft({
    recipient: recipientOf(contact),
    subject: subject || "聯繫事項",
    body: "",
    tone: "neutral",
    points: [point],
    attachments: (session.attachments || []).map((a) => ({ ...a })),
  });
  session.state = "drafting";
  session.candidates = [];
  session.pending = null;
  session.locked = false;
  session.status_label = "草稿討論中";
  return reply(session, "草稿已擬好。" + readback(session.draft));
}

function adhoc(email) {
  return { id: "direct:" + email.toLowerCase(), name: email.toLowerCase(), role_company: "未加入通訊錄", email: email.toLowerCase() };
}

function resolveRecipient(session, recipient, content) {
  session.pending = { recipient, content };
  const emailMatch = String(recipient).match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  if (emailMatch && isValidContactEmail(emailMatch[0])) {
    const email = emailMatch[0].toLowerCase();
    const known = session.contacts.find((c) => norm(c.email) === email);
    return makeDraft(session, known || adhoc(email));
  }
  const matches = findCandidates(session.contacts, recipient);
  if (matches.length === 1) return makeDraft(session, matches[0]);
  if (matches.length > 1) {
    session.state = "awaiting_contact_choice";
    session.candidates = matches.map((c) => ({ id: c.id, ...recipientOf(c) }));
    session.status_label = "請選擇收件者";
    return reply(session, "找到多位符合的聯絡人：" +
      session.candidates.map((c, i) => "第 " + (i + 1) + " 位，" + describe(c)).join("；") +
      "。請問要寄給哪一位？");
  }
  session.state = "missing_contact";
  session.candidates = [];
  session.status_label = "找不到收件者";
  return reply(session, "在通訊錄中找不到「" + (recipient || "指定的收件者") +
    "」。請先到「📇 通訊錄」新增聯絡人，或直接提供收件者的 Email。");
}

export function createVoiceComposeSession(options = {}) {
  const userId = typeof options.userId === "string" ? options.userId.trim().toLowerCase() : "";
  if (!userId) throw new Error("缺少使用者識別資料。");
  const contacts = Array.isArray(options.contacts) ? options.contacts.map((c) => ({
    id: c.id, name: c.name, role_company: c.role_company, email: c.email,
  })) : [];
  return {
    userId,
    contacts,
    state: "idle",
    draft: null,
    attachments: [],
    attachment_counter: 0,
    candidates: [],
    pending: null,
    spoken_summary: "請告訴我要寫信給誰，以及想表達的重點。",
    transcript: [],
    locked: false,
    confirmation_token: null,
    status_label: "尚未開始",
    sent: false,
    error: null,
    userSettings: options.userSettings ? { ...options.userSettings, paid_fallback: false } : null,
    paid_fallback: false,
  };
}

export function refreshComposeContacts(session, contacts) {
  const next = clone(session);
  if (next.locked) return next;
  next.contacts = (Array.isArray(contacts) ? contacts : []).map((c) => ({
    id: c.id, name: c.name, role_company: c.role_company, email: c.email,
  }));
  return next;
}

export function selectDisambiguatedContact(session, contactId) {
  const next = clone(session);
  if (next.locked || next.state !== "awaiting_contact_choice") return next;
  const candidate = next.candidates.find((c) => c.id === contactId);
  if (!candidate) return reply(next, "這個選項不在候選名單中，請重新選擇收件者。");
  return makeDraft(next, candidate);
}

function chooseFromText(session, text) {
  const cleaned = text.replace(/[。！!，,\s]/g, "");
  const ordinal = cleaned.match(/^(?:選|選擇|就選|我選)?第?([一二三四五六七八九十1-9]|10)(?:位|個|號)?$/);
  if (ordinal) {
    const map = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
    const index = (map[ordinal[1]] || Number(ordinal[1])) - 1;
    if (session.candidates[index]) return [session.candidates[index]];
  }
  const q = norm(text.replace(/^(?:選擇|選|就選|寄給|我選)\s*/, "").replace(/[。！!]+$/, ""));
  const exact = session.candidates.filter((c) => norm(c.name) === q || norm(c.email) === q);
  if (exact.length) return exact;
  const matched = findCandidates(session.candidates, q);
  if (matched.length) return matched;
  return session.candidates.filter((c) =>
    [c.name, c.role_company, c.email].some((v) => norm(v).includes(q)) && q.length > 0
  );
}

function isConfirmation(text) {
  return CONFIRMATIONS.has(String(text).normalize("NFKC").replace(/[\s，,。.!！、]/g, ""));
}

function token() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return "confirm_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function finalizeComposeSession(session, options = {}) {
  const next = clone(session);
  next.paid_fallback = false;
  if (next.locked || next.state === "confirmed_ready_to_send") {
    return reply(next, "這份草稿已經定案，不會重複產生確認碼。郵件尚未寄出。");
  }
  if (next.state !== "drafting" || !next.draft) {
    next.error = "DRAFT_REQUIRED";
    return reply(next, "目前還沒有可定案的草稿，請先指定收件者與內容。");
  }
  const settings = Object.prototype.hasOwnProperty.call(options || {}, "userSettings")
    ? options.userSettings
    : next.userSettings;
  if (!settings || settings.allow_compose_send !== true || settings.paid_fallback === true || next.paid_fallback !== false) {
    next.error = "COMPOSE_DISABLED";
    return reply(next, "目前尚未啟用暗星協助寄送新郵件，因此草稿仍保留，沒有定案也沒有寄出。請到設定中啟用後再確認。");
  }
  const d = next.draft;
  if (!d.recipient || !isValidContactEmail(d.recipient.email) || !String(d.subject || "").trim() || !String(d.body || "").trim()) {
    next.error = "INVALID_DRAFT";
    return reply(next, "草稿資料不完整，請補齊收件者、主旨與內文。");
  }
  const currentAttachments = Array.isArray(next.attachments) ? next.attachments : [];
  const attachmentCheck = validateComposeAttachments([], currentAttachments);
  if (attachmentCheck.rejected.length) {
    next.error = "INVALID_ATTACHMENT";
    return reply(next, "附件檢查未通過，請移除不符合規定的附件後再定案。");
  }
  const preview = createComposePreviewDraft({
    to: d.recipient.email,
    subject: d.subject,
    brief: d.body,
  }, settings);
  const checked = preview.ok
    ? confirmComposeSend(preview, {
      confirmed: true,
      confirmationToken: preview.confirmation_token,
      body_preview: d.body,
    }, settings)
    : preview;
  if (!checked.ok) {
    next.error = checked.code || "CONFIRMATION_FAILED";
    return reply(next, "寄信安全檢查未通過，草稿仍保留，郵件沒有寄出。");
  }
  next.draft = {
    ...next.draft,
    attachments: Object.freeze(currentAttachments.map((a) => Object.freeze(attachmentMetadata(a)))),
  };
  next.state = "confirmed_ready_to_send";
  next.locked = true;
  next.confirmation_token = token();
  next.status_label = FINAL_STATUS;
  next.sent = false;
  next.error = null;
  next.finalized_at = new Date().toISOString();
  return reply(next, "草稿已定案並鎖定，狀態為「" + FINAL_STATUS + "」。郵件尚未透過外部 SMTP 寄出。");
}

export function unlockComposeSession(session) {
  const next = clone(session);
  if (!next.locked || !next.draft) return next;
  next.locked = false;
  next.state = "drafting";
  next.confirmation_token = null;
  setAttachments(next, (next.attachments || []).map((a) => ({ ...a })));
  next.finalized_at = null;
  next.status_label = "草稿討論中";
  next.error = null;
  return reply(next, "草稿已解鎖，先前的確認碼已失效。" + readback(next.draft));
}

export function processComposeTurn(session, userUtterance, options = {}) {
  const next = clone(session);
  next.paid_fallback = false;
  next.error = null;
  const text = String(userUtterance ?? "").trim().slice(0, 2000);
  if (!text) return reply(next, "我沒有收到內容，請再說一次或改用文字輸入。");
  next.transcript.push({ speaker: "user", text });

  if (next.locked) {
    if (text === "解鎖草稿" || text === "解鎖") return unlockComposeSession(next);
    return reply(next, "這份草稿已定案並鎖定。若要修改，請明確解鎖草稿，或開始一份新草稿。");
  }

  if (isConfirmation(text)) {
    const settings = Object.prototype.hasOwnProperty.call(options || {}, "userSettings")
      ? options.userSettings
      : next.userSettings;
    return finalizeComposeSession(next, { userSettings: settings });
  }

  if (next.state === "idle") {
    const parsed = parseInitial(text);
    return resolveRecipient(next, parsed.recipient, parsed.content);
  }

  if (next.state === "awaiting_contact_choice") {
    const choices = chooseFromText(next, text);
    if (choices.length === 1) return makeDraft(next, choices[0]);
    return reply(next, "還無法確定收件者，請選擇：" +
      next.candidates.map((c, i) => "第 " + (i + 1) + " 位，" + describe(c)).join("；") + "。");
  }

  if (next.state === "missing_contact") {
    const previous = next.pending || { recipient: "", content: "" };
    const email = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
    if (email) return resolveRecipient(next, email[0], previous.content);
    if (/^(?:請|幫我)?(?:寫信給|寄給|寄信給|寫給)/.test(text)) {
      const parsed = parseInitial(text);
      return resolveRecipient(next, parsed.recipient, parsed.content || previous.content);
    }
    if (/^(?:重試|重新尋找|已新增|已經新增|新增好了)/.test(text)) {
      return resolveRecipient(next, previous.recipient, previous.content);
    }
    return resolveRecipient(next, text.replace(/^(?:收件者是|收件者[:：]?)\s*/, ""), previous.content);
  }

  if (next.state === "drafting" && next.draft) {
    let draft = { ...next.draft, points: next.draft.points.slice() };
    let changed = false;

    const subject = text.match(/^(?:請)?(?:把)?(?:修改主旨|更改主旨|改主旨|主旨)\s*(?:改成|改為|更改為|換成|換為|為|成|[:：])\s*(.+)$/) ||
      text.match(/^(?:請)?(?:把)?主旨\s*(?:改|修改)\s*(.+)$/);
    if (subject && subject[1].trim()) {
      draft.subject = subject[1].trim().replace(/[。]+$/, "");
      changed = true;
    } else {
      const append = text.match(/^(?:請)?(?:幫我)?(?:再加上|再加|加上|加入|補充|補上|補進|新增內容|增加|添加|加一點)\s*[:：]?\s*(.+)$/);
      if (append && append[1].trim()) {
        let addition = append[1].trim();
        if (/^(?:今天|明天|後天|本週|這週|下週|下周|下星期|這星期|週[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}[月\/日])/.test(addition) &&
            !/[，,。]/.test(addition) && Array.from(addition).length <= 24 &&
            !/(?:請|會|要|將|希望|我們)/.test(addition)) {
          addition = "時間為" + addition;
        }
        if (!draft.points.includes(addition)) draft.points.push(addition);
        changed = true;
      } else if (/^(?:請)?(?:語氣)?(?:再)?(?:客氣|正式|禮貌|禮貌一點|專業)(?:一點|一些|點)?[。！!]?$/.test(text) ||
                 /^(?:請)?(?:語氣)?(?:再)?(?:更|再更)(?:客氣|正式|禮貌|專業)(?:一點|一些)?[。！!]?$/.test(text) ||
                 /^(?:請)?語氣(?:再)?(?:改成|改為)?(?:客氣|正式|禮貌)/.test(text)) {
        draft.tone = "formal";
        changed = true;
      } else if (/簡短|精簡|短一點|短一些|簡潔/.test(text) && text.length <= 20) {
        draft.tone = "concise";
        changed = true;
      } else if (/輕鬆|口語|隨性|親切|自然一點/.test(text) && text.length <= 20) {
        draft.tone = "casual";
        changed = true;
      } else if (/^(?:重新朗讀|再讀一次|重聽|朗讀草稿|再念一次)[。！!]?$/.test(text)) {
        return reply(next, readback(next.draft));
      }
    }

    if (!changed) {
      return reply(next, "我還沒有修改草稿。你可以說「語氣再客氣一點」、「簡短一點」、「主旨改成……」或「加上下週三下午兩點」。確定後請說「好，就這樣寫」。");
    }
    next.draft = renderDraft(draft);
    next.status_label = "草稿討論中";
    return reply(next, "已更新草稿。" + readback(next.draft));
  }
  return reply(next, "請開始一份新草稿。");
}

export const MAX_COMPOSE_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const DANGEROUS_ATTACHMENT_EXTENSIONS = new Set([
  "exe", "scr", "bat", "js", "jse", "vbs", "vbe", "iso", "img", "cmd", "msi", "ps1",
  "com", "pif", "hta", "docm", "xlsm", "pptm", "apk", "jar", "dll", "sh", "wsf", "lnk",
]);
const ATTACHMENT_TYPES = {
  image: new Set(["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "avif"]),
  video: new Set(["mp4", "mov", "m4v", "webm", "avi", "mkv", "3gp", "3gpp"]),
  document: new Set(["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv"]),
};
const DANGEROUS_ATTACHMENT_MIME = /(?:x-msdownload|x-msdos-program|x-dosexec|x-executable|x-ms-installer|x-iso9660-image|javascript|ecmascript|x-sh$|x-shellscript|macroenabled|x-ms-shortcut|vnd\.android\.package-archive)/i;

export function classifyComposeAttachment(file) {
  const name = typeof file?.name === "string" ? file.name : "";
  const normalized = name.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s.]+$/g, "");
  const parts = normalized.toLowerCase().split(".").map((part) => part.trim());
  const extensions = parts.slice(1);
  const mime = String(file?.type ?? file?.mime ?? "").toLowerCase().split(";")[0].trim();
  if (extensions.some((ext) => DANGEROUS_ATTACHMENT_EXTENSIONS.has(ext)) || DANGEROUS_ATTACHMENT_MIME.test(mime)) {
    return { ok: false, code: "DANGEROUS_ATTACHMENT", message: "無法附加「" + name + "」：不允許執行檔、指令碼或含巨集的危險檔案。" };
  }
  const ext = extensions[extensions.length - 1] || "";
  for (const [category, allowed] of Object.entries(ATTACHMENT_TYPES)) {
    if (allowed.has(ext)) return { ok: true, category };
  }
  return { ok: false, code: "UNSUPPORTED_ATTACHMENT", message: "無法附加「" + (name || "未命名檔案") + "」：僅支援圖片、文件與影片。" };
}

export function formatAttachmentSize(size) {
  const n = Number(size);
  if (!Number.isFinite(n) || n < 0) return "0 KB";
  if (n >= 1024 * 1024) return (n / (1024 * 1024)).toFixed(2) + " MB";
  return (n / 1024).toFixed(n < 10240 ? 1 : 0) + " KB";
}

export function describeComposeAttachments(attachments) {
  const list = Array.isArray(attachments) ? attachments : [];
  return list.length ? "另外已附加 " + list.length + " 個檔案：" + list.map((a) => a.name).join("、") + "。" : "";
}

function attachmentMetadata(a) {
  return { name: a.name, mime: a.mime, size: a.size, category: a.category };
}

function setAttachments(session, attachments) {
  session.attachments = attachments;
  if (session.draft) session.draft = { ...session.draft, attachments: attachments.map((a) => ({ ...a })) };
}

// Pure validation: accepts File-like objects and returns metadata only.
export function validateComposeAttachments(existing, incoming) {
  const current = Array.isArray(existing) ? existing : [];
  let files = [];
  try { files = incoming == null ? [] : Array.from(incoming); } catch {
    return { accepted: [], rejected: [{ index: -1, name: "", code: "INVALID_ATTACHMENT", message: "無法讀取所選檔案。" }] };
  }
  let total = current.reduce((sum, a) => sum + (Number.isFinite(a?.size) ? a.size : 0), 0);
  const accepted = [];
  const rejected = [];
  files.forEach((file, index) => {
    const name = typeof file?.name === "string" ? file.name : "";
    const classified = classifyComposeAttachment(file);
    if (!classified.ok) {
      rejected.push({ index, name, code: classified.code, message: classified.message });
      return;
    }
    const size = file?.size;
    if (typeof size !== "number" || !Number.isFinite(size) || size < 0) {
      rejected.push({ index, name, code: "INVALID_ATTACHMENT", message: "無法附加「" + name + "」：檔案大小無效。" });
      return;
    }
    if (total + size > MAX_COMPOSE_ATTACHMENT_BYTES) {
      rejected.push({ index, name, code: "ATTACHMENT_TOO_LARGE", message: "無法附加「" + name + "」：所有附件合計不可超過 25 MB，請移除部分檔案或選擇較小的檔案。" });
      return;
    }
    total += size;
    accepted.push({
      index, name,
      mime: String(file.type ?? file.mime ?? ""),
      size,
      category: classified.category,
    });
  });
  return { accepted, rejected };
}

export function addComposeAttachments(session, files) {
  const next = clone(session);
  if (next.locked) {
    return { session: next, added: [], rejected: [{ index: -1, name: "", code: "DRAFT_LOCKED", message: "草稿已鎖定，請先解鎖草稿再新增附件。" }] };
  }
  const current = Array.isArray(next.attachments) ? next.attachments : [];
  const { accepted, rejected } = validateComposeAttachments(current, files);
  const added = [];
  let counter = Number.isInteger(next.attachment_counter) ? next.attachment_counter : 0;
  for (const item of accepted) {
    counter += 1;
    added.push({ id: "attachment_" + counter, ...attachmentMetadata(item), index: item.index });
  }
  next.attachment_counter = counter;
  setAttachments(next, [...current, ...added.map(({ index, ...metadata }) => metadata)]);
  const messages = [];
  if (added.length) messages.push("已新增附件。");
  if (rejected.length) messages.push(...rejected.map((r) => r.message));
  if (messages.length) reply(next, messages.join(" "));
  return { session: next, added, rejected };
}

export function removeComposeAttachment(session, attachmentId) {
  const next = clone(session);
  if (next.locked) return next;
  const current = Array.isArray(next.attachments) ? next.attachments : [];
  const removed = current.find((a) => a.id === attachmentId);
  if (!removed) return next;
  setAttachments(next, current.filter((a) => a.id !== attachmentId));
  return reply(next, "已移除附件「" + removed.name + "」。");
}
