import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_DRAFT_HISTORY_ITEMS, draftHistoryStorageKey, listDraftHistory,
  saveDraftHistoryRecord, deleteDraftHistoryRecord, clearDraftHistory,
} from "../draft-history-store.mjs";

function memory() {
  const data = new Map();
  return {
    data,
    getItem: (key) => data.has(key) ? data.get(key) : null,
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: (key) => data.delete(key),
  };
}
function record(overrides = {}) {
  return {
    recipient: { name: "王小明", role_company: "台積電", email: "ming@example.com" },
    subject: "下週合作提案",
    body: "王小明 您好：想與您討論下週合作提案。",
    attachments: [],
    status: "draft",
    paid_fallback: false,
    ...overrides,
  };
}
test("saves, upserts, lists newest first, deletes, and clears drafts", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-26T16:05:00.000Z") });
  const s = memory();
  const a = saveDraftHistoryRecord("alice", record({ subject: "第一封" }), s);
  t.mock.timers.tick(60000);
  const b = saveDraftHistoryRecord("alice", record({ subject: "第二封" }), s);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.notEqual(a.record.id, b.record.id);
  assert.deepEqual(listDraftHistory("alice", s).map((r) => r.id), [b.record.id, a.record.id]);

  t.mock.timers.tick(60000);
  const updated = saveDraftHistoryRecord("alice", { ...a.record, subject: "第一封已定案", status: "confirmed_ready_to_send" }, s);
  assert.equal(updated.ok, true);
  assert.equal(updated.record.created_at, a.record.created_at);
  assert.notEqual(updated.record.updated_at, a.record.updated_at);
  assert.equal(updated.record.paid_fallback, false);
  assert.deepEqual(listDraftHistory("alice", s).map((r) => r.subject), ["第一封已定案", "第二封"]);

  assert.equal(deleteDraftHistoryRecord("alice", a.record.id, s).deleted, true);
  assert.equal(deleteDraftHistoryRecord("alice", "missing", s).deleted, false);
  assert.deepEqual(listDraftHistory("alice", s).map((r) => r.id), [b.record.id]);
  assert.equal(clearDraftHistory("alice", s).ok, true);
  assert.deepEqual(listDraftHistory("alice", s), []);
});

test("keeps only the 50 newest records", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-26T00:00:00.000Z") });
  const s = memory();
  assert.equal(MAX_DRAFT_HISTORY_ITEMS, 50);
  for (let i = 0; i < 55; i += 1) {
    assert.equal(saveDraftHistoryRecord("alice", record({ id: "d" + i, subject: "草稿 " + i }), s).ok, true);
    t.mock.timers.tick(1000);
  }
  const list = listDraftHistory("alice", s);
  assert.equal(list.length, 50);
  assert.equal(list[0].id, "d54");
  assert.equal(list[49].id, "d5");
  for (let i = 0; i < 5; i += 1) assert.equal(list.some((r) => r.id === "d" + i), false);
});

test("stores the Taipei date and time across a UTC day boundary", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-26T16:05:00.000Z") });
  const s = memory();
  const saved = saveDraftHistoryRecord("alice", record(), s).record;
  assert.equal(saved.created_at, "2026-12-26T16:05:00.000Z");
  assert.equal(saved.updated_at, saved.created_at);
  assert.equal(saved.timestamp_display, "2026/12/27 00:05");
  assert.match(saved.timestamp_display, /^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/);
});

test("persists only attachment metadata", () => {
  const s = memory();
  const file = new File(["PRIVATE_FILE_CONTENT"], "照片.png", { type: "image/png" });
  const saved = saveDraftHistoryRecord("alice", record({
    attachments: [{
      name: "照片.png", size: file.size, mime: "image/png", category: "image",
      bytes: new Uint8Array([1, 2, 3]),
      buffer: new ArrayBuffer(4),
      file,
      dataUrl: "data:image/png;base64,PRIVATE_DATA_URL",
    }],
  }), s);
  assert.equal(saved.ok, true);
  assert.deepEqual(saved.record.attachments, [{ name: "照片.png", size: file.size, mime: "image/png", category: "image" }]);
  const raw = s.getItem(draftHistoryStorageKey("alice"));
  for (const forbidden of ["bytes", "buffer", '"file"', "dataUrl", "PRIVATE_FILE_CONTENT", "PRIVATE_DATA_URL"]) {
    assert.equal(raw.includes(forbidden), false, forbidden);
  }
});

test("rejects secrets and never persists confirmation tokens", () => {
  const s = memory();
  const saved = saveDraftHistoryRecord("alice", record({
    status: "confirmed_ready_to_send",
    confirmation_token: "confirm_private_local_value",
  }), s);
  assert.equal(saved.ok, true);
  const before = s.getItem(draftHistoryStorageKey("alice"));
  assert.equal(before.includes("confirmation_token"), false);
  assert.equal(before.includes("confirm_private_local_value"), false);

  const session = saveDraftHistoryRecord("alice", {
    state: "confirmed_ready_to_send",
    locked: true,
    confirmation_token: "confirm_another_private_value",
    draft: record(),
    attachments: [],
  }, s);
  assert.equal(session.ok, true);
  assert.equal(session.record.status, "confirmed_ready_to_send");
  assert.equal(s.getItem(draftHistoryStorageKey("alice")).includes("confirm_another_private_value"), false);
  deleteDraftHistoryRecord("alice", session.record.id, s);

  const secrets = [
    record({ password: "placeholder" }),
    record({ token: "placeholder" }),
    record({ apiKey: "placeholder" }),
    record({ body: "gsk_1234567890abcdef" }),
    record({ subject: "AIzaSyTest1234567890" }),
    record({ body: "ghp_1234567890abcdefghij" }),
    record({ body: "sk-1234567890abcdefghij" }),
    record({ body: "Bearer abcdefghijk" }),
    record({ body: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature" }),
    record({ attachments: [{ name: "a.pdf", size: 1, mime: "application/pdf", category: "document", nested: { password: "x" } }] }),
  ];
  for (const input of secrets) {
    const result = saveDraftHistoryRecord("alice", input, s);
    assert.equal(result.ok, false);
    assert.equal(result.code, "SECRET_DETECTED");
    assert.equal(s.getItem(draftHistoryStorageKey("alice")), before);
  }
});

test("isolates draft history by normalized user ID", () => {
  const s = memory();
  const a = saveDraftHistoryRecord(" Alice ", record({ id: "same", subject: "Alice 草稿" }), s);
  const b = saveDraftHistoryRecord("bob", record({ id: "same", subject: "Bob 草稿" }), s);
  assert.equal(a.ok && b.ok, true);
  assert.equal(draftHistoryStorageKey(" Alice "), "darkstar_mail_shield_draft_history_v1:alice");
  assert.equal(listDraftHistory("alice", s)[0].subject, "Alice 草稿");
  assert.equal(listDraftHistory("bob", s)[0].subject, "Bob 草稿");
  assert.deepEqual(listDraftHistory("carol", s), []);
  deleteDraftHistoryRecord("alice", "same", s);
  assert.equal(listDraftHistory("bob", s).length, 1);
  saveDraftHistoryRecord("alice", record(), s);
  clearDraftHistory("bob", s);
  assert.equal(listDraftHistory("alice", s).length, 1);
  assert.deepEqual(listDraftHistory("bob", s), []);
  assert.equal(saveDraftHistoryRecord("", record(), s).ok, false);
});

test("does not overwrite corrupted history and reports storage failures", () => {
  const s = memory();
  const key = draftHistoryStorageKey("alice");
  s.setItem(key, "{broken");
  assert.equal(saveDraftHistoryRecord("alice", record(), s).code, "CORRUPTED_HISTORY");
  assert.equal(s.getItem(key), "{broken");
  const full = memory();
  full.setItem = () => { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; };
  assert.equal(saveDraftHistoryRecord("alice", record(), full).code, "STORAGE_FULL");
});
