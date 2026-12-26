import test from "node:test";
import assert from "node:assert/strict";
import {
  BUILTIN_TW_EMAIL_TEMPLATES, TEMPLATES_SIGNATURE_PREFIX,
  getSignatureConfig, saveSignatureConfig, applySignatureToBody, removeSignatureFromBody,
  listEmailTemplates, saveCustomTemplate, deleteCustomTemplate, applyTemplateToDraft,
} from "../templates-signature-store.mjs";

function memory() {
  const data = new Map();
  return {
    data,
    getItem: (k) => data.has(k) ? data.get(k) : null,
    setItem: (k, v) => data.set(k, String(v)),
  };
}
const custom = { title: "我的範本", subject: "給{{recipient_name}}的信", body: "{{recipient_name}} 您好：\n\n這是自訂內容。" };

test("founder and other users have different default signatures", () => {
  const s = memory();
  assert.deepEqual(getSignatureConfig("n_950143@hotmail.com", s), { text: "AIVAULT 開創者", autoAppend: true });
  assert.deepEqual(getSignatureConfig(" N_950143@Hotmail.com ", s), { text: "AIVAULT 開創者", autoAppend: true });
  assert.deepEqual(getSignatureConfig("alice", s), { text: "", autoAppend: true });
  assert.equal(s.data.size, 0);
});

test("saves and updates signatures and appends them idempotently", () => {
  const s = memory();
  const founder = "n_950143@hotmail.com";
  assert.equal(saveSignatureConfig(founder, { text: "新的簽名", autoAppend: true }, s).ok, true);
  assert.deepEqual(getSignatureConfig(founder, s), { text: "新的簽名", autoAppend: true });
  const config = getSignatureConfig(founder, s);
  const once = applySignatureToBody("內文", config);
  assert.equal(once, "內文\n\n--\n新的簽名");
  assert.equal(applySignatureToBody(once, config), once);
  assert.equal(applySignatureToBody(once + "\n", config), once + "\n");
  assert.equal(removeSignatureFromBody(once, config.text), "內文");

  assert.equal(saveSignatureConfig(founder, { text: "新的簽名", autoAppend: false }, s).ok, true);
  assert.equal(applySignatureToBody("內文", getSignatureConfig(founder, s)), "內文");
  assert.equal(applySignatureToBody("內文", { text: "", autoAppend: true }), "內文");
});

test("provides four built-in Taiwan templates and protects them from deletion", () => {
  const s = memory();
  assert.deepEqual(BUILTIN_TW_EMAIL_TEMPLATES.map((t) => t.title), ["商務合作邀約", "會議時間確認", "正式感謝信", "專案進度回報"]);
  for (const t of BUILTIN_TW_EMAIL_TEMPLATES) {
    assert.equal(t.builtin, true);
    const result = deleteCustomTemplate("alice", t.id, s);
    assert.equal(result.ok, false);
    assert.equal(result.code, "BUILTIN_TEMPLATE");
    assert.equal(saveCustomTemplate("alice", { ...custom, id: t.id }, s).ok, false);
  }
  assert.equal(listEmailTemplates("alice", s).length, 4);
});

test("adds, edits, and deletes custom templates with per-user isolation", () => {
  const s = memory();
  const added = saveCustomTemplate("alice", custom, s);
  assert.equal(added.ok, true);
  assert.equal(added.template.builtin, false);
  const id = added.template.id;
  const edited = saveCustomTemplate("alice", { ...custom, id, title: "修改後範本" }, s);
  assert.equal(edited.ok, true);
  assert.equal(listEmailTemplates("alice", s).length, 5);
  assert.equal(listEmailTemplates("alice", s).find((t) => t.id === id).title, "修改後範本");

  saveSignatureConfig("alice", { text: "Alice", autoAppend: false }, s);
  assert.equal(listEmailTemplates("bob", s).length, 4);
  assert.deepEqual(getSignatureConfig("bob", s), { text: "", autoAppend: true });
  assert.equal(deleteCustomTemplate("bob", id, s).ok, false);
  assert.equal(saveCustomTemplate("bob", { ...custom, id }, s).ok, false);
  assert.ok(s.data.has(TEMPLATES_SIGNATURE_PREFIX + "alice"));

  assert.equal(deleteCustomTemplate("alice", id, s).ok, true);
  assert.equal(listEmailTemplates("alice", s).length, 4);
  assert.deepEqual(getSignatureConfig("alice", s), { text: "Alice", autoAppend: false });
});

test("applies templates while preserving recipient and attachments", () => {
  const draft = {
    recipient: { name: "王小明", role_company: "台積電", email: "ming@example.com" },
    subject: "原主旨",
    body: "原內文",
    attachments: [{ id: "attachment_1", name: "提案.pdf", size: 12, mime: "application/pdf", category: "document" }],
    tone: "neutral",
    points: ["原內文"],
  };
  const original = structuredClone(draft);
  for (const template of BUILTIN_TW_EMAIL_TEMPLATES) {
    const result = applyTemplateToDraft(template, draft, { text: "AIVAULT 開創者", autoAppend: true });
    assert.deepEqual(result.recipient, draft.recipient);
    assert.deepEqual(result.attachments, draft.attachments);
    assert.ok(result.body.startsWith("王小明 您好："));
    assert.ok(result.body.endsWith("\n\n--\nAIVAULT 開創者"));
    assert.equal(/\{\{.*?\}\}/.test(result.subject + result.body), false);
  }
  assert.deepEqual(draft, original);

  const empty = applyTemplateToDraft(BUILTIN_TW_EMAIL_TEMPLATES[0], null, { text: "", autoAppend: true });
  assert.equal(empty.recipient, null);
  assert.ok(empty.body.startsWith("您好："));
  assert.ok(empty.subject.includes("貴單位"));
  assert.deepEqual(empty.attachments, []);

  const unsigned = applyTemplateToDraft(BUILTIN_TW_EMAIL_TEMPLATES[1], draft, { text: "簽名", autoAppend: false });
  assert.equal(unsigned.body.includes("--\n簽名"), false);
});

test("rejects secrets in signatures and custom templates without changing storage", () => {
  const s = memory();
  saveSignatureConfig("alice", { text: "Alice", autoAppend: true }, s);
  const key = TEMPLATES_SIGNATURE_PREFIX + "alice";
  const before = s.getItem(key);
  const secrets = [
    "password=placeholder",
    "token=placeholder",
    "gsk_1234567890abcdef",
    "AIzaSyTest1234567890",
    "ghp_1234567890abcdefghij",
    "sk-1234567890abcdefghij",
    "Bearer abcdefghijk",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature",
  ];
  for (const secret of secrets) {
    const sig = saveSignatureConfig("alice", { text: secret, autoAppend: true }, s);
    assert.equal(sig.ok, false);
    assert.equal(sig.code, "SECRET_DETECTED");
    for (const field of ["title", "subject", "body"]) {
      const result = saveCustomTemplate("alice", { ...custom, [field]: secret }, s);
      assert.equal(result.ok, false);
      assert.equal(result.code, "SECRET_DETECTED");
    }
    assert.equal(s.getItem(key), before);
  }
});

test("does not overwrite corrupted template storage", () => {
  const s = memory();
  const key = TEMPLATES_SIGNATURE_PREFIX + "alice";
  s.setItem(key, "{broken");
  assert.equal(saveSignatureConfig("alice", { text: "Alice", autoAppend: true }, s).ok, false);
  assert.equal(s.getItem(key), "{broken");
});
