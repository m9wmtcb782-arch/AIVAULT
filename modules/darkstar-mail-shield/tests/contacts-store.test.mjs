import test from "node:test";
import assert from "node:assert/strict";
import {
  listContacts, addContact, updateContact, deleteContact, searchContacts, contactsStorageKey,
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
