import test from "node:test";
import assert from "node:assert/strict";
import {
  listContacts, addContact, updateContact, deleteContact, searchContacts, contactsStorageKey,
  decodeQuotedPrintableUtf8, parseVcardContacts, importContactsFromVcard,
  exportContactsBackup, validateAndParseContactsBackup, importContactsFromJson,
} from "../contacts-store.mjs";

function memory() {
  const data = new Map();
  return {
    data,
    getItem: (key) => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, String(value)),
  };
}
const ming = { name: "王小明", role_company: "台積電 工程師", email: "Ming.Wang@example.com" };
const hua = { name: "王小華", role_company: "台積電 經理", email: "hua@example.com" };

test("adds, edits, searches, and deletes contacts", () => {
  const s = memory();
  assert.deepEqual(listContacts("alice", s), []);
  const a = addContact("alice", ming, s);
  const b = addContact("alice", hua, s);
  assert.equal(typeof a.id, "string");
  assert.notEqual(a.id, b.id);
  assert.equal(a.email, "ming.wang@example.com");
  assert.equal(new Date(a.updated_at).toISOString(), a.updated_at);
  assert.equal(listContacts("alice", s).length, 2);

  assert.deepEqual(searchContacts("alice", "王", s).map((c) => c.id), [a.id, b.id]);
  assert.deepEqual(searchContacts("alice", "台積電", s).map((c) => c.id), [a.id, b.id]);
  assert.deepEqual(searchContacts("alice", "MING.WANG", s).map((c) => c.id), [a.id]);
  assert.deepEqual(searchContacts("alice", "經理", s).map((c) => c.id), [b.id]);
  assert.deepEqual(searchContacts("alice", "example", s).map((c) => c.id), [a.id, b.id]);
  assert.deepEqual(searchContacts("alice", "exampl", s).map((c) => c.id), [a.id, b.id]);

  const updated = updateContact("alice", a.id, { role_company: "聯發科 主任" }, s);
  assert.equal(updated.id, a.id);
  assert.equal(updated.role_company, "聯發科 主任");
  assert.equal(updated.name, ming.name);
  assert.throws(() => updateContact("alice", a.id, { email: hua.email }, s), /相同的 Email/);
  assert.equal(deleteContact("alice", a.id, s), true);
  assert.equal(deleteContact("alice", a.id, s), false);
  assert.deepEqual(listContacts("alice", s).map((c) => c.id), [b.id]);
});

test("rejects missing fields, invalid emails, duplicates, and secrets", () => {
  const s = memory();
  const invalid = [
    { ...ming, name: "" },
    { ...ming, name: "   " },
    { ...ming, name: undefined },
    { ...ming, role_company: "" },
    { ...ming, role_company: undefined },
    { ...ming, email: "" },
    { ...ming, email: undefined },
    { ...ming, email: "not-an-email" },
    { ...ming, email: "a@b" },
    { ...ming, email: "a b@example.com" },
    { ...ming, password: "placeholder" },
    { ...ming, token: "placeholder" },
    { ...ming, apiKey: "placeholder" },
    { ...ming, metadata: { api_key: "placeholder" } },
    null,
  ];
  for (const input of invalid) assert.throws(() => addContact("alice", input, s));
  assert.equal(listContacts("alice", s).length, 0);
  const a = addContact("alice", ming, s);
  assert.throws(() => addContact("alice", { ...hua, email: "MING.WANG@example.com" }, s), /相同的 Email/);
  assert.throws(() => addContact("alice", { ...hua, id: a.id }, s), /識別碼重複/);
  assert.throws(() => updateContact("alice", a.id, { token: "placeholder" }, s));
  assert.throws(() => updateContact("alice", a.id, { email: "bad" }, s));
  assert.throws(() => updateContact("alice", a.id, { name: "" }, s));
  assert.deepEqual(listContacts("alice", s), [a]);
});

test("isolates contacts strictly by normalized user ID", () => {
  const s = memory();
  const a = addContact(" Alice ", ming, s);
  assert.equal(contactsStorageKey(" Alice "), "darkstar_mail_shield_contacts_v1:alice");
  assert.equal(s.data.has("darkstar_mail_shield_contacts_v1:alice"), true);
  assert.equal(listContacts("alice", s).length, 1);
  assert.deepEqual(listContacts("bob", s), []);
  assert.deepEqual(searchContacts("bob", "王", s), []);
  assert.throws(() => updateContact("bob", a.id, { name: "其他人" }, s), /找不到/);
  assert.equal(deleteContact("bob", a.id, s), false);
  const b = addContact("bob", ming, s);
  assert.notEqual(a.id, b.id);
  deleteContact("bob", b.id, s);
  assert.equal(listContacts("alice", s).length, 1);
  assert.throws(() => listContacts("", s));
  assert.throws(() => listContacts(null, s));
});

test("does not overwrite corrupted stored contacts", () => {
  const s = memory();
  s.setItem(contactsStorageKey("alice"), "{broken");
  assert.throws(() => listContacts("alice", s), /無法讀取/);
  assert.throws(() => addContact("alice", ming, s), /無法讀取/);
  assert.equal(s.getItem(contactsStorageKey("alice")), "{broken");
});

function qp(text) {
  return [...new TextEncoder().encode(text)].map((b) => "=" + b.toString(16).toUpperCase().padStart(2, "0")).join("");
}
function vcard(version, lines) {
  return ["BEGIN:VCARD", "VERSION:" + version, ...lines, "END:VCARD"].join("\r\n");
}

test("parses vCard 3.0 and 4.0 Chinese contacts, Apple groups, and folded lines", () => {
  const text = [
    vcard("3.0", [
      "N:王;錯誤;;;",
      "FN:王小明",
      "ORG:台積",
      "TITLE:研發經理",
      "item1.EMAIL;type=INTERNET;type=pref:MING@Example.COM",
    ]).replace("ORG:台積", "ORG:台積\r\n 電;;"),
    vcard("4.0", [
      "N:陳;美玲;;;",
      "ORG:玉山銀行\\;台北\\,分行;",
      "TITLE:專員",
      "EMAIL:mailto:mei@example.com",
    ]),
    vcard("4.0", [
      "N:Smith;Jane;;;",
      "EMAIL:jane@example.com",
    ]),
    vcard("3.0", ["FN:沒有信箱"]),
    "begin:vcard\nversion:4.0\nfn:測試\n\t聯絡人\nnote:第一行\\n第二行\norg:公司\\\\部門\nemail:test@\n example.com\nend:vcard",
  ].join("\r\n");
  const parsed = parseVcardContacts(text);
  assert.equal(parsed.contacts.length, 4);
  assert.equal(parsed.skipped, 1);
  assert.equal(parsed.contacts[0].name, "王小明");
  assert.equal(parsed.contacts[0].role_company, "台積電 / 研發經理");
  assert.equal(parsed.contacts[0].email, "ming@example.com");
  assert.equal(parsed.contacts[1].name, "陳美玲");
  assert.equal(parsed.contacts[1].role_company, "玉山銀行;台北,分行 / 專員");
  assert.equal(parsed.contacts[2].name, "Jane Smith");
  assert.equal(parsed.contacts[2].role_company, "一般聯絡人");
  assert.equal(parsed.contacts[3].name, "測試聯絡人");
  assert.equal(parsed.contacts[3].role_company, "公司\\部門");
  assert.equal(parsed.contacts[3].email, "test@example.com");
});

test("decodes quoted-printable UTF-8 names and organizations", () => {
  const encoded = qp("陳小華");
  assert.equal(decodeQuotedPrintableUtf8(encoded.slice(0, 9) + "=\r\n" + encoded.slice(9)), "陳小華");
  assert.equal(decodeQuotedPrintableUtf8("A=\nB"), "AB");
  const text = vcard("3.0", [
    "FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:" + encoded.slice(0, 6) + "=\r\n" + encoded.slice(6),
    "ORG;ENCODING=QUOTED-PRINTABLE;CHARSET=UTF-8:" + qp("中華電信") + ";",
    "TITLE:工程師",
    "EMAIL:" + "chen@example.com",
  ]);
  const parsed = parseVcardContacts(text);
  assert.equal(parsed.skipped, 0);
  assert.equal(parsed.contacts[0].name, "陳小華");
  assert.equal(parsed.contacts[0].role_company, "中華電信 / 工程師");
});

test("imports and merges vCards by normalized email within one user", () => {
  const s = memory();
  const existing = addContact("alice", ming, s);
  addContact("bob", { name: "Bob", role_company: "其他", email: "bob@example.com" }, s);
  const text = [
    vcard("3.0", ["FN:王小明", "ORG:聯發科", "TITLE:經理", "EMAIL:MING.WANG@example.com"]),
    vcard("4.0", ["FN:新聯絡人", "EMAIL:new@example.com"]),
    vcard("4.0", ["FN:新聯絡人", "EMAIL:NEW@example.com"]),
    vcard("3.0", ["FN:沒有信箱", "TEL:123"]),
    vcard("3.0", ["FN:錯誤信箱", "EMAIL:invalid"]),
  ].join("\r\n");
  assert.deepEqual(importContactsFromVcard("alice", text, s), { ok: true, added: 1, updated: 1, skipped: 2, total: 2 });
  const contacts = listContacts("alice", s);
  assert.equal(contacts[0].id, existing.id);
  assert.equal(contacts[0].role_company, "聯發科 / 經理");

  const minimal = vcard("4.0", ["FN:王小明", "EMAIL:ming.wang@example.com"]);
  assert.deepEqual(importContactsFromVcard("alice", minimal, s), { ok: true, added: 0, updated: 0, skipped: 0, total: 2 });
  assert.equal(listContacts("alice", s)[0].role_company, "聯發科 / 經理");
  assert.deepEqual(listContacts("bob", s).map((c) => c.email), ["bob@example.com"]);

  const before = s.getItem(contactsStorageKey("alice"));
  assert.equal(importContactsFromVcard("alice", "not a vcard", s).ok, false);
  const secret = vcard("3.0", ["FN:gsk_1234567890abcdef", "EMAIL:x@example.com"]);
  assert.equal(importContactsFromVcard("alice", secret, s).code, "SECRET_DETECTED");
  assert.equal(s.getItem(contactsStorageKey("alice")), before);
});

test("exports and restores JSON backups with per-user isolation", () => {
  const s = memory();
  addContact("alice", ming, s);
  addContact("alice", hua, s);
  addContact("bob", { name: "Bob", role_company: "其他", email: "bob@example.com" }, s);
  const backup = exportContactsBackup("alice", s);
  assert.equal(backup.schema_version, "1.0");
  assert.equal(backup.kind, "mail_shield_contacts_backup");
  assert.equal(backup.paid_fallback, false);
  assert.equal(new Date(backup.exported_at).toISOString(), backup.exported_at);
  assert.equal(backup.contacts.length, 2);
  assert.equal(JSON.stringify(backup).includes("bob@example.com"), false);
  assert.equal(validateAndParseContactsBackup(backup).ok, true);

  const target = memory();
  assert.deepEqual(importContactsFromJson("carol", JSON.stringify(backup), target), { ok: true, added: 2, updated: 0, skipped: 0, total: 2 });
  assert.deepEqual(listContacts("carol", target), backup.contacts);
  assert.deepEqual(importContactsFromJson("carol", backup, target), { ok: true, added: 0, updated: 0, skipped: 0, total: 2 });

  updateContact("bob", listContacts("bob", s)[0].id, { name: "Bob" }, s);
  assert.deepEqual(importContactsFromJson("bob", backup, s), { ok: true, added: 2, updated: 0, skipped: 0, total: 3 });
  assert.equal(listContacts("alice", s).length, 2);

  const changed = structuredClone(backup);
  changed.contacts[0].name = "王大明";
  assert.deepEqual(importContactsFromJson("alice", changed, s), { ok: true, added: 0, updated: 1, skipped: 0, total: 2 });
  assert.equal(listContacts("alice", s)[0].name, "王大明");
});

test("rejects malformed, invalid, and secret-containing JSON without changing storage", () => {
  const s = memory();
  addContact("alice", ming, s);
  const before = s.getItem(contactsStorageKey("alice"));
  const backup = exportContactsBackup("alice", s);
  const cases = [
    "{broken",
    null,
    [],
    { ...backup, kind: "other" },
    { ...backup, paid_fallback: true },
    { ...backup, schema_version: "2.0" },
    { ...backup, contacts: {} },
    { ...backup, contacts: [{ ...backup.contacts[0], email: "bad" }] },
  ];
  for (const input of cases) {
    assert.equal(importContactsFromJson("alice", input, s).ok, false);
    assert.equal(s.getItem(contactsStorageKey("alice")), before);
  }
  const secrets = [
    { ...backup, password: "placeholder" },
    { ...backup, contacts: [{ ...backup.contacts[0], appPassword: "placeholder" }] },
    { ...backup, contacts: [{ ...backup.contacts[0], nested: { apiKey: "placeholder" } }] },
    { ...backup, token: "placeholder" },
    { ...backup, secret: "placeholder" },
    ...[
      "gsk_1234567890abcdef",
      "AIzaSyTest1234567890",
      "ghp_1234567890abcdefghij",
      "sk-1234567890abcdefghij",
      "Bearer abcdefghijk",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature",
    ].map((value) => ({ ...backup, contacts: [{ ...backup.contacts[0], role_company: value }] })),
  ];
  for (const input of secrets) {
    const result = importContactsFromJson("alice", JSON.stringify(input), s);
    assert.equal(result.ok, false);
    assert.equal(result.code, "SECRET_DETECTED");
    assert.equal(s.getItem(contactsStorageKey("alice")), before);
  }
});
