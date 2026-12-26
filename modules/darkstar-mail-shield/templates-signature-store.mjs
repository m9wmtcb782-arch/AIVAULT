// Per-user local email templates and personal signatures.
export const TEMPLATES_SIGNATURE_PREFIX = "darkstar_mail_shield_templates_sig_v1:";
export const paid_fallback = false;

const FOUNDER = "n_950143@hotmail.com";
const SECRET_KEY = /password|passwd|pwd|token|api[_-]?key|secret|credential|authorization|private[_-]?key|密碼|權杖/i;
const SECRET_VALUE = /(?:password\s*[=:：]|passwd\s*[=:：]|token\s*[=:：]|api[_-]?key\s*[=:：]|gsk_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]+|\bBearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

export const BUILTIN_TW_EMAIL_TEMPLATES = Object.freeze([
  {
    id: "builtin_business_cooperation",
    title: "商務合作邀約",
    subject: "合作邀約：期待與{{recipient_role_company}}進一步交流",
    body: "{{recipient_name}} 您好：\n\n感謝您撥冗閱讀這封信。我們一直關注貴單位的發展，誠摯邀請您探討未來合作的可能性。\n\n若您有興趣，期待能安排一段方便的時間，向您介紹合作構想並聆聽您的建議。\n\n敬祝 順心",
    builtin: true,
  },
  {
    id: "builtin_meeting_confirmation",
    title: "會議時間確認",
    subject: "會議時間確認",
    body: "{{recipient_name}} 您好：\n\n想與您確認接下來的會議時間。請問您這週或下週何時方便？\n\n確認時間後，我會再提供會議議程與相關資料。若有需要調整之處，也歡迎隨時告知。\n\n感謝您的協助，敬祝 順心",
    builtin: true,
  },
  {
    id: "builtin_formal_thanks",
    title: "正式感謝信",
    subject: "感謝您的協助與支持",
    body: "{{recipient_name}} 您好：\n\n衷心感謝您撥冗參與並提供寶貴的建議與協助。\n\n您的支持讓我們獲益良多，期待未來仍有機會繼續交流與合作。\n\n再次致上謝意，敬祝 順心",
    builtin: true,
  },
  {
    id: "builtin_project_progress",
    title: "專案進度回報",
    subject: "專案進度回報",
    body: "{{recipient_name}} 您好：\n\n以下向您回報目前的專案進度：\n\n一、已完成事項：目前階段的工作已依計畫推進。\n二、進行中事項：團隊正持續處理後續工作。\n三、下一步安排：完成確認後，將再向您更新進度。\n\n若您有任何建議或需要補充的資訊，歡迎隨時告訴我。\n\n敬祝 順心",
    builtin: true,
  },
].map((t) => Object.freeze(t)));

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  throw e;
}
function errorResult(e) {
  return {
    ok: false,
    code: e?.code || (e?.name === "QuotaExceededError" ? "STORAGE_FULL" : "STORAGE_ERROR"),
    error: e?.name === "QuotaExceededError" ? "瀏覽器儲存空間不足，無法儲存範本或簽名檔。" : (e?.message || "無法使用範本與簽名檔。"),
  };
}
function userKey(userId) {
  if (typeof userId !== "string" || !userId.trim()) fail("INVALID_USER", "缺少使用者識別資料。");
  return TEMPLATES_SIGNATURE_PREFIX + userId.trim().toLowerCase();
}
function resolveStorage(storage) {
  if (storage != null) {
    if (typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      fail("STORAGE_UNAVAILABLE", "無法使用範本與簽名檔儲存空間。");
    }
    return storage;
  }
  try {
    if (globalThis.localStorage) return globalThis.localStorage;
  } catch { /* Storage may be blocked. */ }
  return fail("STORAGE_UNAVAILABLE", "無法使用範本與簽名檔儲存空間。");
}
function hasSecret(value, seen = new Set()) {
  if (typeof value === "string") return SECRET_VALUE.test(value);
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return true;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (SECRET_KEY.test(key) || hasSecret(value[key], seen)) return true;
  }
  return false;
}
function guard(value) {
  if (hasSecret(value)) fail("SECRET_DETECTED", "內容含有疑似密碼、權杖或 API 金鑰，未儲存。");
}
function field(value, label, max, required = false) {
  if (typeof value !== "string") fail("INVALID_INPUT", label + "格式無效。");
  const text = value.replace(/\r\n?/g, "\n").trim();
  if (required && !text) fail("INVALID_INPUT", "請填寫" + label + "。");
  if (text.length > max) fail("INVALID_INPUT", label + "不可超過 " + max + " 個字。");
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) fail("INVALID_INPUT", label + "含有無效字元。");
  return text;
}
function signatureValue(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("INVALID_INPUT", "簽名檔格式無效。");
  guard(input);
  const text = field(input.text, "簽名檔", 1000);
  if (typeof input.autoAppend !== "boolean") fail("INVALID_INPUT", "自動附加簽名檔設定無效。");
  return { text, autoAppend: input.autoAppend };
}
function templateValue(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("INVALID_INPUT", "範本格式無效。");
  guard(input);
  const title = field(input.title, "範本名稱", 80, true);
  const subject = field(input.subject, "主旨", 200, true);
  const body = field(input.body, "內文", 5000, true);
  if (/[\r\n]/.test(title) || /[\r\n]/.test(subject)) fail("INVALID_INPUT", "範本名稱與主旨不可包含換行。");
  return { title, subject, body };
}
function defaults(userId) {
  return {
    signature: {
      text: userId.trim().toLowerCase() === FOUNDER ? "AIVAULT 開創者" : "",
      autoAppend: true,
    },
    templates: [],
  };
}
function readData(userId, store) {
  const key = userKey(userId);
  const raw = store.getItem(key);
  if (raw == null || raw === "") return defaults(userId);
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.templates)) throw new Error("invalid");
    const signature = signatureValue(data.signature);
    const ids = new Set(BUILTIN_TW_EMAIL_TEMPLATES.map((t) => t.id));
    const templates = data.templates.map((t) => {
      const value = templateValue(t);
      if (typeof t.id !== "string" || !t.id || ids.has(t.id)) throw new Error("invalid");
      ids.add(t.id);
      return { id: t.id, ...value, builtin: false };
    });
    return { signature, templates };
  } catch {
    return fail("CORRUPTED_STORAGE", "範本與簽名檔資料無效，未覆寫現有資料。");
  }
}
function writeData(userId, store, data) {
  store.setItem(userKey(userId), JSON.stringify({
    signature: data.signature,
    templates: data.templates,
    paid_fallback: false,
  }));
}
function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return "template_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function getSignatureConfig(userId, storage) {
  return { ...readData(userId, resolveStorage(storage)).signature };
}

export function saveSignatureConfig(userId, config, storage) {
  try {
    userKey(userId);
    const signature = signatureValue(config);
    const store = resolveStorage(storage);
    const data = readData(userId, store);
    data.signature = signature;
    writeData(userId, store, data);
    return { ok: true, signature: { ...signature }, paid_fallback: false };
  } catch (e) {
    return errorResult(e);
  }
}

export function applySignatureToBody(body, signatureConfig) {
  const original = body == null ? "" : String(body);
  if (!signatureConfig || signatureConfig.autoAppend !== true) return original;
  const signature = String(signatureConfig.text ?? "").replace(/\r\n?/g, "\n").trim();
  if (!signature) return original;
  const normalized = original.replace(/\r\n?/g, "\n").trimEnd();
  const suffix = "--\n" + signature;
  if (normalized === suffix || normalized.endsWith("\n" + suffix)) return original;
  if (!normalized) return suffix;
  return normalized + "\n\n" + suffix;
}

// Remove a previously managed signature when the user changes or disables it.
export function removeSignatureFromBody(body, signature) {
  const original = String(body ?? "");
  const text = String(signature ?? "").replace(/\r\n?/g, "\n").trim();
  if (!text) return original;
  const normalized = original.replace(/\r\n?/g, "\n").trimEnd();
  const suffix = "--\n" + text;
  if (normalized === suffix) return "";
  if (normalized.endsWith("\n" + suffix)) return normalized.slice(0, -suffix.length).trimEnd();
  return original;
}

export function listEmailTemplates(userId, storage) {
  const data = readData(userId, resolveStorage(storage));
  return [...BUILTIN_TW_EMAIL_TEMPLATES.map((t) => ({ ...t })), ...data.templates.map((t) => ({ ...t }))];
}

export function saveCustomTemplate(userId, input, storage) {
  try {
    userKey(userId);
    const value = templateValue(input);
    if (input.id != null && BUILTIN_TW_EMAIL_TEMPLATES.some((t) => t.id === input.id)) {
      fail("BUILTIN_TEMPLATE", "內建範本不可修改，請另存為自訂範本。");
    }
    const store = resolveStorage(storage);
    const data = readData(userId, store);
    let template;
    if (input.id != null && input.id !== "") {
      const index = data.templates.findIndex((t) => t.id === input.id);
      if (index < 0) fail("NOT_FOUND", "找不到要修改的自訂範本。");
      template = { id: data.templates[index].id, ...value, builtin: false };
      data.templates[index] = template;
    } else {
      let id;
      do { id = newId(); } while (data.templates.some((t) => t.id === id));
      template = { id, ...value, builtin: false };
      data.templates.push(template);
    }
    writeData(userId, store, data);
    return { ok: true, template: { ...template }, paid_fallback: false };
  } catch (e) {
    return errorResult(e);
  }
}

export function deleteCustomTemplate(userId, templateId, storage) {
  try {
    userKey(userId);
    if (BUILTIN_TW_EMAIL_TEMPLATES.some((t) => t.id === templateId)) {
      fail("BUILTIN_TEMPLATE", "內建範本不可刪除。");
    }
    const store = resolveStorage(storage);
    const data = readData(userId, store);
    const next = data.templates.filter((t) => t.id !== templateId);
    if (next.length === data.templates.length) fail("NOT_FOUND", "找不到要刪除的自訂範本。");
    data.templates = next;
    writeData(userId, store, data);
    return { ok: true, deleted: true, paid_fallback: false };
  } catch (e) {
    return errorResult(e);
  }
}

export function applyTemplateToDraft(template, currentDraft, signatureConfig) {
  if (!template || typeof template.subject !== "string" || typeof template.body !== "string") {
    fail("INVALID_TEMPLATE", "請選擇有效的郵件範本。");
  }
  guard({ title: template.title ?? "", subject: template.subject, body: template.body });
  if (signatureConfig) guard(signatureConfig);
  const current = currentDraft && typeof currentDraft === "object" ? currentDraft : {};
  const recipient = current.recipient;
  const hasRecipient = Boolean(recipient && (String(recipient.name || "").trim() || String(recipient.email || "").trim()));
  const name = hasRecipient ? String(recipient.name || "").trim() || String(recipient.email || "").trim() : "";
  const company = hasRecipient ? String(recipient.role_company || "").trim() : "";

  function substitute(text, kind) {
    let output = text;
    if (!hasRecipient && kind === "body") {
      // Avoid an awkward repeated greeting such as "您好 您好：".
      output = output.replace(/\{\{recipient_name\}\}\s*您好/g, "您好");
    }
    output = output.replace(/\{\{(recipient_name|recipient_role_company)\}\}/g, (_, key) => {
      if (key === "recipient_name") return name || "貴單位";
      return company || "貴單位";
    });
    return output;
  }

  const subject = substitute(template.subject, "subject").replace(/[\r\n]+/g, " ").trim();
  let body = substitute(template.body, "body").replace(/\r\n?/g, "\n").trim();
  if (!/^(?:[^\n]{0,120}(?:您好|你好|好|安)|Hi\b|Hello\b|Dear\b)/i.test(body)) {
    body = (name || "貴單位") + " 您好：\n\n" + body;
  }
  const draft = {
    ...current,
    recipient: recipient ? { ...recipient } : recipient ?? null,
    attachments: Array.isArray(current.attachments) ? current.attachments.map((a) => ({ ...a })) : [],
    subject,
    body: applySignatureToBody(body, signatureConfig),
    tone: current.tone || "neutral",
    points: [body],
  };
  return draft;
}
