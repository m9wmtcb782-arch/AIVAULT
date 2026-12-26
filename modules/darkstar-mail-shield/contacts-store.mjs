// Per-user local contacts for Dark Star mail shield.
export const CONTACTS_STORAGE_PREFIX = "darkstar_mail_shield_contacts_v1:";

const EMAIL = /^[^\s@<>(),;:"\[\]]+@[^\s@<>(),;:"\[\].]+(?:\.[^\s@<>(),;:"\[\].]+)+$/;
const SECRET_KEY = /password|passwd|pwd|token|api[_-]?key|secret|credential|authorization|private[_-]?key|密碼|權杖/i;
const SECRET_VALUE = /(?:\b(?:gsk_|ghp_|github_pat_|sk-)[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,}|\bBearer\s+\S+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;
const ALLOWED = new Set(["id", "name", "role_company", "email", "updated_at"]);

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

export function normalizeContactsUserId(userId) {
  if (typeof userId !== "string" || !userId.trim()) fail("INVALID_USER", "缺少使用者識別資料。");
  return userId.trim().toLowerCase();
}

export function contactsStorageKey(userId) {
  return CONTACTS_STORAGE_PREFIX + normalizeContactsUserId(userId);
}

export function isValidContactEmail(value) {
  return typeof value === "string" && value.length <= 254 && EMAIL.test(value);
}

function resolveStorage(storage) {
  if (storage !== undefined && storage !== null) {
    if (typeof storage.getItem !== "function" || typeof storage.setItem !== "function") {
      fail("STORAGE_UNAVAILABLE", "無法使用通訊錄儲存空間。");
    }
    return storage;
  }
  try {
    const local = globalThis.window?.localStorage || globalThis.localStorage;
    if (local) return local;
  } catch { /* Storage may be blocked by the browser. */ }
  return fail("STORAGE_UNAVAILABLE", "無法使用通訊錄儲存空間。");
}

function inspectSecrets(value, seen = new Set()) {
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && SECRET_VALUE.test(value)) fail("SECRET_REJECTED", "通訊錄不可儲存密碼、權杖或 API 金鑰。");
    return;
  }
  if (seen.has(value)) fail("INVALID_CONTACT", "聯絡人資料格式無效。");
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (SECRET_KEY.test(key)) fail("SECRET_REJECTED", "通訊錄不可儲存密碼、權杖或 API 金鑰。");
    inspectSecrets(value[key], seen);
  }
  seen.delete(value);
}

function requiredText(value, label, max) {
  if (typeof value !== "string" || !value.trim()) fail("INVALID_CONTACT", "請填寫" + label + "。");
  const text = value.trim();
  if (text.length > max || /[\u0000-\u001f\u007f]/.test(text)) fail("INVALID_CONTACT", label + "格式無效或過長。");
  return text;
}

export function validateContact(contact) {
  if (!contact || typeof contact !== "object" || Array.isArray(contact)) fail("INVALID_CONTACT", "聯絡人資料格式無效。");
  inspectSecrets(contact);
  for (const key of Object.keys(contact)) {
    if (!ALLOWED.has(key)) fail("INVALID_CONTACT", "不支援的聯絡人欄位：" + key);
  }
  const id = requiredText(contact.id, "聯絡人識別碼", 120);
  const name = requiredText(contact.name, "姓名", 100);
  const role_company = requiredText(contact.role_company, "職業／公司", 150);
  const email = typeof contact.email === "string" ? contact.email.trim() : "";
  if (!isValidContactEmail(email)) fail("INVALID_EMAIL", "請填寫有效的 Email。");
  const updated_at = contact.updated_at;
  if (typeof updated_at !== "string" || Number.isNaN(Date.parse(updated_at)) || new Date(updated_at).toISOString() !== updated_at) {
    fail("INVALID_CONTACT", "聯絡人更新時間無效。");
  }
  return { id, name, role_company, email: email.toLowerCase(), updated_at };
}

function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  return "contact_" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function listContacts(userId, storage) {
  const key = contactsStorageKey(userId);
  const store = resolveStorage(storage);
  const raw = store.getItem(key);
  if (raw == null || raw === "") return [];
  let data;
  try {
    data = JSON.parse(raw);
    if (!Array.isArray(data)) throw new Error("not an array");
    const contacts = data.map(validateContact);
    const ids = new Set(contacts.map((c) => c.id));
    const emails = new Set(contacts.map((c) => c.email));
    if (ids.size !== contacts.length || emails.size !== contacts.length) throw new Error("duplicates");
    return contacts;
  } catch {
    return fail("CORRUPT_STORAGE", "通訊錄資料無法讀取，原有資料未變更。");
  }
}

function save(userId, contacts, storage) {
  resolveStorage(storage).setItem(contactsStorageKey(userId), JSON.stringify(contacts));
}

function checkInput(input, isUpdate = false) {
  if (!input || typeof input !== "object" || Array.isArray(input)) fail("INVALID_CONTACT", "聯絡人資料格式無效。");
  inspectSecrets(input);
  for (const key of Object.keys(input)) {
    if (!ALLOWED.has(key)) fail("INVALID_CONTACT", "不支援的聯絡人欄位：" + key);
  }
  if (isUpdate && Object.prototype.hasOwnProperty.call(input, "id")) {
    fail("INVALID_CONTACT", "不可變更聯絡人識別碼。");
  }
}

export function addContact(userId, contact, storage) {
  const contacts = listContacts(userId, storage);
  checkInput(contact);
  let id = contact.id;
  if (id === undefined) {
    do { id = newId(); } while (contacts.some((c) => c.id === id));
  }
  const created = validateContact({
    ...contact,
    id,
    updated_at: new Date().toISOString(),
  });
  if (contacts.some((c) => c.id === created.id)) fail("DUPLICATE_ID", "聯絡人識別碼重複。");
  if (contacts.some((c) => c.email === created.email)) fail("DUPLICATE_EMAIL", "通訊錄已有相同的 Email。");
  save(userId, [...contacts, created], storage);
  return { ...created };
}

export function updateContact(userId, contactId, patch, storage) {
  const contacts = listContacts(userId, storage);
  checkInput(patch, true);
  const index = contacts.findIndex((c) => c.id === contactId);
  if (index < 0) fail("NOT_FOUND", "找不到這位聯絡人。");
  const updated = validateContact({
    ...contacts[index],
    ...patch,
    id: contacts[index].id,
    updated_at: new Date().toISOString(),
  });
  if (contacts.some((c, i) => i !== index && c.email === updated.email)) fail("DUPLICATE_EMAIL", "通訊錄已有相同的 Email。");
  contacts[index] = updated;
  save(userId, contacts, storage);
  return { ...updated };
}

export function deleteContact(userId, contactId, storage) {
  const contacts = listContacts(userId, storage);
  const next = contacts.filter((c) => c.id !== contactId);
  if (next.length === contacts.length) return false;
  save(userId, next, storage);
  return true;
}

function normalize(value) {
  return String(value ?? "").normalize("NFKC").trim().toLowerCase();
}

function oneEditAway(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

export function searchContacts(userId, query, storage) {
  const contacts = listContacts(userId, storage);
  const q = normalize(query);
  if (!q) return contacts;
  const terms = q.split(/\s+/).filter(Boolean);
  const ranked = [];
  for (const contact of contacts) {
    const fields = [contact.name, contact.role_company, contact.email].map(normalize);
    let score = 0;
    let matched = true;
    for (const term of terms) {
      if (fields.some((f) => f === term)) score += 100;
      else if (fields.some((f) => f.includes(term))) score += 50;
      else if (term.length >= 4 && /^[a-z0-9._-]+$/.test(term) &&
        fields.some((f) => f.split(/[\s@./_-]+/).some((word) => word.length >= 4 && oneEditAway(term, word)))) score += 10;
      else { matched = false; break; }
    }
    if (matched) ranked.push({ contact, score });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.map((item) => item.contact);
}

export function decodeQuotedPrintableUtf8(str) {
  const text = String(str ?? "").replace(/=\r\n|=\n|=\r/g, "");
  const encoder = new TextEncoder();
  const bytes = [];
  for (let i = 0; i < text.length;) {
    if (text[i] === "=" && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      const ch = String.fromCodePoint(text.codePointAt(i));
      bytes.push(...encoder.encode(ch));
      i += ch.length;
    }
  }
  return new TextDecoder("utf-8").decode(new Uint8Array(bytes));
}

function splitVcard(text, separator, limit = Infinity) {
  const out = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      current += ch + text[i + 1];
      i += 1;
      continue;
    }
    if (ch === '"' && separator === ":") quoted = !quoted;
    if (ch === separator && !quoted && out.length < limit - 1) {
      out.push(current);
      current = "";
    } else current += ch;
  }
  out.push(current);
  return out;
}

function unescapeVcard(value) {
  return String(value ?? "").replace(/\\([\\,;nN])/g, (_, ch) => (ch === "n" || ch === "N") ? "\n" : ch);
}

function cleanVcardText(value) {
  return unescapeVcard(value).replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

function parseVcardLine(line) {
  // The value starts at the first colon outside a quoted parameter.
  let colon = -1;
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const parts = head.split(";");
  const property = parts[0].trim().split(".").pop().toUpperCase();
  const params = parts.slice(1).map((p) => p.trim().toUpperCase());
  let value = line.slice(colon + 1);
  if (params.some((p) => p === "ENCODING=QUOTED-PRINTABLE" || p === "QUOTED-PRINTABLE")) {
    value = decodeQuotedPrintableUtf8(value);
  }
  return { property, params, value };
}

function nameFromStructured(value) {
  const parts = splitVcard(value, ";").map(cleanVcardText);
  const family = parts[0] || "";
  const given = parts[1] || "";
  const additional = parts[2] || "";
  const prefix = parts[3] || "";
  const suffix = parts[4] || "";
  const cjk = /[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/u;
  if ([family, given, additional].some((p) => cjk.test(p))) {
    return [family, given, additional].filter(Boolean).join("");
  }
  return [prefix, given, additional, family, suffix].filter(Boolean).join(" ");
}

export function parseVcardContacts(vcfText) {
  if (typeof vcfText !== "string") fail("INVALID_VCARD", "無法讀取 vCard 聯絡人檔案。");
  const text = vcfText.replace(/^\uFEFF/, "");
  const rawLines = text.split(/\r\n|\n|\r/);
  const lines = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    let line = rawLines[i];
    if (/^[ \t]/.test(line) && lines.length) {
      lines[lines.length - 1] += line.slice(1);
      continue;
    }
    const head = line.slice(0, line.indexOf(":") < 0 ? line.length : line.indexOf(":"));
    if (/(?:^|;)(?:ENCODING=)?QUOTED-PRINTABLE(?:;|$)/i.test(head)) {
      while (line.endsWith("=") && i + 1 < rawLines.length) {
        line = line.slice(0, -1) + rawLines[i + 1];
        i += 1;
      }
    }
    lines.push(line);
  }

  const contacts = [];
  let skipped = 0;
  let card = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (/^BEGIN:VCARD$/i.test(line)) {
      if (card) skipped += 1;
      card = [];
      continue;
    }
    if (/^END:VCARD$/i.test(line)) {
      if (!card) continue;
      const get = (property) => card.find((p) => p.property === property)?.value || "";
      const name = cleanVcardText(get("FN")) || nameFromStructured(get("N"));
      const org = splitVcard(get("ORG"), ";").map(cleanVcardText).filter(Boolean).join(" ");
      const title = cleanVcardText(get("TITLE"));
      const emails = card.filter((p) => p.property === "EMAIL").map((p) => ({
        value: cleanVcardText(p.value).replace(/^mailto:/i, "").trim().toLowerCase(),
        preferred: p.params.some((param) => param === "PREF=1" || param === "TYPE=PREF" || param === "PREF" || /^TYPE=.*,?PREF/.test(param)),
      })).filter((e) => isValidContactEmail(e.value));
      emails.sort((a, b) => Number(b.preferred) - Number(a.preferred));
      const role = [org, title].filter(Boolean).join(" / ");
      if (!name || !emails.length) skipped += 1;
      else contacts.push({
        name,
        role_company: role || "一般聯絡人",
        email: emails[0].value,
        role_provided: Boolean(role),
      });
      card = null;
      continue;
    }
    if (card && line) {
      const parsed = parseVcardLine(raw);
      if (parsed) card.push(parsed);
    }
  }
  if (card) skipped += 1;
  return { contacts, skipped };
}

const BACKUP_SECRET_VALUE = /(?:gsk_[A-Za-z0-9_-]+|AIza[A-Za-z0-9_-]+|gh[pousr]_[A-Za-z0-9_-]+|github_pat_[A-Za-z0-9_]+|sk-[A-Za-z0-9_-]+|\bBearer\s+\S+|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i;

function containsBackupSecret(value, seen = new Set()) {
  if (typeof value === "string") return BACKUP_SECRET_VALUE.test(value);
  if (!value || typeof value !== "object") return false;
  if (seen.has(value)) return false;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (SECRET_KEY.test(key) || containsBackupSecret(value[key], seen)) return true;
  }
  return false;
}

function importError(code, error) {
  return { ok: false, code, error };
}

function mergeImportedContacts(userId, incoming, skipped, storage) {
  const store = resolveStorage(storage);
  const current = listContacts(userId, store);
  const byEmail = new Map(current.map((c, i) => [c.email, i]));
  const ids = new Set(current.map((c) => c.id));
  let added = 0;
  let updated = 0;
  const now = new Date().toISOString();

  for (const item of incoming) {
    const email = item.email.trim().toLowerCase();
    if (byEmail.has(email)) {
      const index = byEmail.get(email);
      const existing = current[index];
      const name = item.name || existing.name;
      const role_company = item.role_provided === false ? existing.role_company : (item.role_company || existing.role_company);
      if (name !== existing.name || role_company !== existing.role_company) {
        current[index] = validateContact({ ...existing, name, role_company, updated_at: now });
        updated += 1;
      }
    } else {
      let id = item.id;
      if (!id || ids.has(id)) {
        do { id = newId(); } while (ids.has(id));
      }
      const created = validateContact({
        id,
        name: item.name,
        role_company: item.role_company,
        email,
        updated_at: item.updated_at || now,
      });
      ids.add(id);
      byEmail.set(email, current.length);
      current.push(created);
      added += 1;
    }
  }
  if (added || updated) store.setItem(contactsStorageKey(userId), JSON.stringify(current));
  return { ok: true, added, updated, skipped, total: current.length };
}

export function importContactsFromVcard(userId, vcfText, storage) {
  try {
    normalizeContactsUserId(userId);
    if (typeof vcfText !== "string" || !/^\s*BEGIN:VCARD\s*$/im.test(vcfText.replace(/^\uFEFF/, ""))) {
      return importError("INVALID_VCARD", "檔案不是有效的 vCard 聯絡人檔案。");
    }
    const parsed = parseVcardContacts(vcfText);
    if (containsBackupSecret(parsed.contacts)) {
      return importError("SECRET_DETECTED", "匯入檔案含有疑似密碼、權杖或 API 金鑰，已拒絕匯入。");
    }
    return mergeImportedContacts(userId, parsed.contacts, parsed.skipped, storage);
  } catch (error) {
    return importError(error?.code || "IMPORT_FAILED", error?.message || "無法匯入聯絡人。");
  }
}

export function exportContactsBackup(userId, storage) {
  const contacts = listContacts(userId, storage).map((c) => ({
    id: c.id,
    name: c.name,
    role_company: c.role_company,
    email: c.email,
    updated_at: c.updated_at,
  }));
  if (containsBackupSecret(contacts)) fail("SECRET_DETECTED", "通訊錄含有疑似機密資料，無法備份。");
  return {
    schema_version: "1.0",
    kind: "mail_shield_contacts_backup",
    exported_at: new Date().toISOString(),
    paid_fallback: false,
    contacts,
  };
}

export function validateAndParseContactsBackup(rawJsonOrObject) {
  try {
    let data = rawJsonOrObject;
    if (typeof data === "string") {
      try { data = JSON.parse(data.replace(/^\uFEFF/, "")); }
      catch { return importError("INVALID_JSON", "JSON 備份檔格式錯誤。"); }
    }
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return importError("INVALID_SCHEMA", "通訊錄備份檔格式無效。");
    }
    if (containsBackupSecret(data)) {
      return importError("SECRET_DETECTED", "備份檔含有疑似密碼、權杖或 API 金鑰，已拒絕匯入。");
    }
    const allowed = new Set(["schema_version", "kind", "exported_at", "paid_fallback", "contacts"]);
    if (Object.keys(data).some((key) => !allowed.has(key)) ||
        data.schema_version !== "1.0" ||
        data.kind !== "mail_shield_contacts_backup" ||
        data.paid_fallback !== false ||
        !Array.isArray(data.contacts) ||
        typeof data.exported_at !== "string" ||
        Number.isNaN(Date.parse(data.exported_at))) {
      return importError("INVALID_SCHEMA", "這不是有效的通訊錄備份檔。");
    }
    const contacts = [];
    const ids = new Set();
    for (const contact of data.contacts) {
      const valid = validateContact(contact);
      if (ids.has(valid.id)) return importError("INVALID_SCHEMA", "備份檔含有重複的聯絡人識別碼。");
      ids.add(valid.id);
      contacts.push(valid);
    }
    return {
      ok: true,
      backup: {
        schema_version: "1.0",
        kind: "mail_shield_contacts_backup",
        exported_at: data.exported_at,
        paid_fallback: false,
        contacts,
      },
    };
  } catch (error) {
    return importError("INVALID_SCHEMA", error?.message || "通訊錄備份檔格式無效。");
  }
}

export function importContactsFromJson(userId, rawJsonOrObject, storage) {
  try {
    normalizeContactsUserId(userId);
    const parsed = validateAndParseContactsBackup(rawJsonOrObject);
    if (!parsed.ok) return parsed;
    return mergeImportedContacts(userId, parsed.backup.contacts, 0, storage);
  } catch (error) {
    return importError(error?.code || "IMPORT_FAILED", error?.message || "無法匯入通訊錄備份。");
  }
}
