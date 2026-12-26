// Local, zero-dependency handoff of explicitly finalized drafts. Never sends email.
export const paid_fallback = false;
export const MAX_HANDOFF_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const DANGEROUS = new Set([
  "exe", "scr", "bat", "js", "jse", "vbs", "vbe", "iso", "img", "cmd", "msi", "ps1",
  "com", "pif", "hta", "docm", "xlsm", "pptm", "apk", "jar", "dll", "sh", "wsf", "lnk",
]);
const DANGEROUS_MIME = /(?:x-msdownload|x-msdos-program|x-dosexec|x-executable|x-ms-installer|x-iso9660-image|javascript|ecmascript|x-sh$|x-shellscript|macroenabled|x-ms-shortcut|vnd\.android\.package-archive)/i;
const MIME = new Map(Object.entries({
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
  webp: "image/webp", heic: "image/heic", heif: "image/heif", bmp: "image/bmp", avif: "image/avif",
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm",
  avi: "video/x-msvideo", mkv: "video/x-matroska", "3gp": "video/3gpp", "3gpp": "video/3gpp",
  pdf: "application/pdf", doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain", csv: "text/csv",
}));
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const HEADER_BREAK = /[\u0000-\u001f\u007f\u0085\u2028\u2029]/;

function fail(code, error) {
  const e = new Error(error);
  e.code = code;
  throw e;
}
function errorResult(e) {
  return { ok: false, code: e?.code || "HANDOFF_FAILED", error: e?.message || "無法建立郵件。", paid_fallback: false };
}
function header(value, label) {
  if (value == null) return "";
  if (typeof value !== "string") fail("INVALID_HEADER", label + "格式無效。");
  if (HEADER_BREAK.test(value)) fail("HEADER_INJECTION", label + "含有換行或無效控制字元，已拒絕建立郵件。");
  return value;
}
function validEmail(value) {
  if (typeof value !== "string" || value.length > 254) return false;
  return /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\].]+(?:\.[^\s@<>(),;:"\[\].]+)+$/.test(value);
}
function address(value, label) {
  if (value && typeof value === "object") {
    return {
      email: header(value.email ?? value.address, label).trim(),
      name: header(value.name, label).trim(),
    };
  }
  return { email: header(value, label).trim(), name: "" };
}

function normalize(input) {
  if (!input || typeof input !== "object" ||
      input.state !== "confirmed_ready_to_send" ||
      input.locked !== true ||
      typeof input.confirmation_token !== "string" ||
      !input.confirmation_token.trim()) {
    fail("DRAFT_NOT_CONFIRMED", "草稿尚未拍板定案並鎖定，無法開啟郵件或下載郵件檔。");
  }
  const nested = input.draft && typeof input.draft === "object" ? input.draft : null;
  const d = nested || input;
  const recipientValue = d.recipient ?? d.to ?? input.recipient ?? input.to;
  if (recipientValue == null || recipientValue === "") {
    fail("DRAFT_NOT_CONFIRMED", "草稿缺少有效的收件者 Email。");
  }
  const recipient = address(recipientValue, "收件者");
  if (typeof recipientValue === "string" && d.recipient_name != null) {
    recipient.name = header(d.recipient_name, "收件者姓名").trim();
  }
  if (!validEmail(recipient.email)) fail("DRAFT_NOT_CONFIRMED", "草稿缺少有效的收件者 Email。");

  const subject = header(d.subject, "主旨");
  const body = d.body ?? "";
  if (typeof body !== "string") fail("INVALID_DRAFT", "郵件內文格式無效。");

  let from = null;
  const fromValue = d.from ?? input.from;
  if (fromValue != null && fromValue !== "") {
    from = address(fromValue, "寄件者");
    if (!validEmail(from.email)) fail("INVALID_HEADER", "寄件者 Email 格式無效。");
  }

  const attachments = d.attachments ?? input.attachments ?? [];
  const sessionAttachments = nested ? (input.attachments ?? []) : attachments;
  if (!Array.isArray(attachments) || !Array.isArray(sessionAttachments)) {
    fail("INVALID_ATTACHMENT", "附件格式無效。");
  }
  const declared = attachments.length ? attachments : sessionAttachments;
  for (const a of [...attachments, ...sessionAttachments]) {
    if (!a || typeof a !== "object") fail("INVALID_ATTACHMENT", "附件格式無效。");
    header(a.name ?? a.filename, "附件檔名");
  }
  return { recipient, from, subject, body, attachments: declared, finalized_at: input.finalized_at ?? d.finalized_at };
}

function utf8(text) {
  return new TextEncoder().encode(text);
}

export function encodeBase64(bytes) {
  const chunks = [];
  let chunk = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    chunk += ALPHABET[a >> 2] +
      ALPHABET[((a & 3) << 4) | (b >> 4)] +
      (hasB ? ALPHABET[((b & 15) << 2) | (c >> 6)] : "=") +
      (hasC ? ALPHABET[c & 63] : "=");
    if (chunk.length >= 8192) {
      chunks.push(chunk);
      chunk = "";
    }
  }
  chunks.push(chunk);
  return chunks.join("");
}

function wrapped(bytes) {
  const encoded = encodeBase64(bytes);
  const lines = [];
  for (let i = 0; i < encoded.length; i += 76) lines.push(encoded.slice(i, i + 76));
  return lines.join("\r\n");
}

function segments(text) {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    return Array.from(new Intl.Segmenter("zh-TW", { granularity: "grapheme" }).segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

function encodedWords(text) {
  const words = [];
  let current = "";
  let size = 0;
  for (const ch of Array.from(text)) {
    const n = utf8(ch).length;
    if (size + n > 45 && current) {
      words.push("=?UTF-8?B?" + encodeBase64(utf8(current)) + "?=");
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  if (current || !words.length) words.push("=?UTF-8?B?" + encodeBase64(utf8(current)) + "?=");
  return words.join("\r\n ");
}

function mailbox(a) {
  return a.name ? encodedWords(a.name) + " <" + a.email + ">" : a.email;
}

function uri(text) {
  try {
    return encodeURIComponent(text);
  } catch {
    return fail("INVALID_DRAFT", "郵件內容含有無效的文字編碼。");
  }
}

export function buildMailtoUrl(confirmedDraft, { maxUrlLength = 1900 } = {}) {
  try {
    const d = normalize(confirmedDraft);
    if (!Number.isFinite(maxUrlLength) || maxUrlLength <= 0) fail("INVALID_LIMIT", "郵件連結長度限制無效。");
    const at = d.recipient.email.lastIndexOf("@");
    const email = uri(d.recipient.email.slice(0, at)) + "@" + uri(d.recipient.email.slice(at + 1));
    const prefix = "mailto:" + email + "?subject=" + uri(d.subject) + "&body=";
    if (prefix.length > maxUrlLength) {
      fail("URL_TOO_LONG", "收件者與主旨已超過郵件連結長度限制，請改下載 .eml 郵件檔。");
    }
    let url = prefix + uri(d.body);
    let truncated = false;
    const warnings = [];
    if (url.length > maxUrlLength) {
      truncated = true;
      const parts = segments(d.body);
      let kept = [];
      let length = prefix.length;
      for (const part of parts) {
        const encoded = uri(part);
        if (length + encoded.length > maxUrlLength) break;
        kept.push(part);
        length += encoded.length;
      }
      for (let i = kept.length - 1; i >= Math.floor(kept.length * 0.7); i -= 1) {
        if (/[\s。！？!?；;，,、.]/u.test(kept[i])) {
          kept = kept.slice(0, i + 1);
          break;
        }
      }
      url = prefix + uri(kept.join("").trimEnd());
      warnings.push("郵件內文過長，已截斷部分內容以開啟郵件 App。完整內容請下載 .eml 郵件檔。");
    }
    const has_attachments = d.attachments.length > 0;
    if (has_attachments) warnings.push("mailto: 不支援自動帶附件，請於郵件 App 補附或改下載 .eml");
    return { ok: true, url, truncated, has_attachments, warnings, paid_fallback: false };
  } catch (e) {
    return errorResult(e);
  }
}

function checkFilename(value, mime = "") {
  const name = header(value, "附件檔名");
  if (!name.trim()) fail("INVALID_ATTACHMENT", "附件缺少檔名。");
  const normalized = name.normalize("NFKC").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, "").replace(/[\s.]+$/g, "");
  const extensions = normalized.toLowerCase().split(".").map((p) => p.trim()).slice(1);
  if (extensions.some((ext) => DANGEROUS.has(ext)) || DANGEROUS_MIME.test(String(mime || ""))) {
    fail("DANGEROUS_ATTACHMENT", "不允許附加執行檔、指令碼或含巨集的危險檔案：「" + name + "」。");
  }
  const base = normalized.split(/[\\/]/).pop() || "";
  const safe = base.replace(/["<>:|?*]/g, "_").trim();
  if (!safe || safe === "." || safe === "..") fail("INVALID_ATTACHMENT", "附件檔名無效。");
  const ext = safe.toLowerCase().split(".").pop();
  return { name: safe, mime: MIME.get(ext) || "application/octet-stream" };
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  return fail("INVALID_ATTACHMENT", "無法讀取附件內容，請重新附加檔案。");
}

function rfcDate(value) {
  let date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) date = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const two = (n) => String(n).padStart(2, "0");
  return days[date.getUTCDay()] + ", " + two(date.getUTCDate()) + " " + months[date.getUTCMonth()] + " " +
    date.getUTCFullYear() + " " + two(date.getUTCHours()) + ":" + two(date.getUTCMinutes()) + ":" +
    two(date.getUTCSeconds()) + " +0000";
}

function rfc2231(text) {
  return uri(text).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function downloadName(subject) {
  let safe = subject.normalize("NFC")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u200b-\u200f\u202a-\u202e\u2060-\u2069]/g, "_")
    .replace(/\s+/g, " ").trim();
  safe = Array.from(safe).slice(0, 60).join("").replace(/^[.\s]+|[.\s]+$/g, "");
  return (safe || "darkstar-mail") + ".eml";
}

export function buildEmlFile(confirmedDraft, attachmentBytesList = []) {
  try {
    const d = normalize(confirmedDraft);
    if (!Array.isArray(attachmentBytesList)) fail("INVALID_ATTACHMENT", "附件內容格式無效。");

    let declaredSize = 0;
    for (const a of d.attachments) {
      checkFilename(a.name ?? a.filename, a.mime ?? a.type);
      if (typeof a.size === "number" && Number.isFinite(a.size)) declaredSize += a.size;
    }
    if (declaredSize > MAX_HANDOFF_ATTACHMENT_BYTES) {
      fail("ATTACHMENT_TOO_LARGE", "所有附件合計不可超過 25 MB。");
    }
    if (d.attachments.length && d.attachments.length !== attachmentBytesList.length) {
      fail("ATTACHMENT_MISSING", "附件內容不完整，請重新附加檔案後再下載郵件檔。");
    }

    const attachments = [];
    let total = 0;
    for (let i = 0; i < attachmentBytesList.length; i += 1) {
      const item = attachmentBytesList[i];
      const meta = d.attachments[i];
      const direct = item instanceof ArrayBuffer || ArrayBuffer.isView(item);
      if (!direct && (!item || typeof item !== "object")) fail("INVALID_ATTACHMENT", "附件格式無效。");
      const name = direct ? (meta?.name ?? meta?.filename) : (item.name ?? item.filename ?? meta?.name ?? meta?.filename);
      const suppliedMime = direct ? (meta?.mime ?? meta?.type ?? "") : (item.mime ?? item.type ?? item.contentType ?? meta?.mime ?? "");
      const checked = checkFilename(name, suppliedMime);
      if (meta && !direct && name !== (meta.name ?? meta.filename)) {
        fail("INVALID_ATTACHMENT", "附件內容與已定案草稿不一致。");
      }
      const bytes = toBytes(direct ? item : (item.bytes ?? item.data ?? item.content));
      total += bytes.byteLength;
      if (total > MAX_HANDOFF_ATTACHMENT_BYTES) {
        fail("ATTACHMENT_TOO_LARGE", "所有附件合計不可超過 25 MB。");
      }
      attachments.push({ ...checked, bytes });
    }

    // The local confirmation token is intentionally omitted from the exported message.
    const headers = [
      "Date: " + rfcDate(d.finalized_at),
      "MIME-Version: 1.0",
    ];
    if (d.from) headers.push("From: " + mailbox(d.from));
    headers.push("To: " + mailbox(d.recipient));
    headers.push("Subject: " + encodedWords(d.subject));

    const textPart = [
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapped(utf8(d.body)),
    ].join("\r\n");

    let eml;
    if (!attachments.length) {
      eml = headers.join("\r\n") + "\r\n" + textPart + "\r\n";
    } else {
      const random = new Uint8Array(12);
      globalThis.crypto.getRandomValues(random);
      const boundary = "----=_DarkStarMailShield_" + Array.from(random, (b) => b.toString(16).padStart(2, "0")).join("");
      headers.push('Content-Type: multipart/mixed; boundary="' + boundary + '"');
      const parts = [headers.join("\r\n"), "", "--" + boundary, textPart];
      for (const a of attachments) {
        const fallback = /^[\x20-\x7e]*$/.test(a.name) && !a.name.includes("=?")
          ? a.name.replace(/["\\]/g, "_")
          : encodedWords(a.name).replace(/\r\n /g, " ");
        parts.push(
          "--" + boundary,
          "Content-Type: " + a.mime,
          'Content-Disposition: attachment; filename="' + fallback + '";',
          " filename*=UTF-8''" + rfc2231(a.name),
          "Content-Transfer-Encoding: base64",
          "",
          wrapped(a.bytes),
        );
      }
      parts.push("--" + boundary + "--", "");
      eml = parts.join("\r\n");
    }
    return {
      ok: true,
      filename: downloadName(d.subject),
      mime: "message/rfc822",
      eml,
      byte_size: utf8(eml).byteLength,
      attachment_count: attachments.length,
      paid_fallback: false,
    };
  } catch (e) {
    return errorResult(e);
  }
}
