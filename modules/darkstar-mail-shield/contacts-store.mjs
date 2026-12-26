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
