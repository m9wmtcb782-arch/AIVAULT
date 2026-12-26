import test from "node:test";
import assert from "node:assert/strict";
import {
  createVoiceComposeSession, processComposeTurn, selectDisambiguatedContact,
  finalizeComposeSession, unlockComposeSession, refreshComposeContacts,
  isSpeechRecognitionSupported, createSpeechRecognizer,
  isSpeechSynthesisSupported, speakZhTw, stopSpeaking,
  addComposeAttachments, removeComposeAttachment, validateComposeAttachments,
  MAX_COMPOSE_ATTACHMENT_BYTES, formatAttachmentSize,
} from "../voice-compose-controller.mjs";

const contacts = [
  { id: "1", name: "王小明", role_company: "台積電 工程師", email: "ming@example.com" },
  { id: "2", name: "王小華", role_company: "台積電 經理", email: "hua@example.com" },
  { id: "3", name: "張大偉", role_company: "聯發科 經理", email: "wei@example.com" },
];
const enabled = { allow_compose_send: true, paid_fallback: false };
const start = () => createVoiceComposeSession({ userId: "alice", contacts, userSettings: enabled });
const draft = () => processComposeTurn(start(), "寫信給王小明討論下週合作提案");

test("unique contact creates a draft and reads it back", () => {
  const initial = start();
  assert.equal(initial.state, "idle");
  const s = processComposeTurn(initial, "寫信給王小明討論下週合作提案");
  assert.equal(initial.state, "idle");
  assert.equal(s.state, "drafting");
  assert.deepEqual(s.draft.recipient, { name: "王小明", role_company: "台積電 工程師", email: "ming@example.com" });
  assert.equal(s.draft.subject, "討論下週合作提案");
  assert.equal(s.draft.body.includes("討論下週合作提案"), true);
  for (const value of ["王小明", "台積電 工程師", "ming@example.com", s.draft.subject]) {
    assert.equal(s.spoken_summary.includes(value), true, value);
  }
  assert.equal(s.paid_fallback, false);

  const second = processComposeTurn(start(), "寄給聯發科張經理說合約已經確認");
  assert.equal(second.draft.recipient.email, "wei@example.com");
  assert.equal(second.draft.body.includes("合約已經確認"), true);
});

test("ambiguous contacts require disambiguation", () => {
  const s = processComposeTurn(start(), "寫信給台積電討論下週合作提案");
  assert.equal(s.state, "awaiting_contact_choice");
  assert.equal(s.candidates.length, 2);
  assert.equal(s.draft, null);
  assert.equal(s.spoken_summary.includes("王小明（台積電 工程師）"), true);
  assert.equal(s.spoken_summary.includes("王小華（台積電 經理）"), true);
  const chosen = selectDisambiguatedContact(s, "2");
  assert.equal(chosen.state, "drafting");
  assert.equal(chosen.draft.recipient.email, "hua@example.com");
  assert.equal(chosen.draft.body.includes("下週合作提案"), true);
  const spoken = processComposeTurn(s, "第二位");
  assert.equal(spoken.draft.recipient.email, "hua@example.com");
});

test("missing contact prompts for a new contact or email", () => {
  let s = processComposeTurn(start(), "寫信給李大同，告訴他明天開會");
  assert.equal(s.state, "missing_contact");
  assert.equal(s.draft, null);
  assert.equal(s.spoken_summary.includes("📇 通訊錄"), true);
  assert.equal(s.spoken_summary.includes("Email"), true);
  const direct = processComposeTurn(s, "li@example.com");
  assert.equal(direct.state, "drafting");
  assert.equal(direct.draft.recipient.email, "li@example.com");
  assert.equal(direct.draft.body.includes("明天開會"), true);

  s = refreshComposeContacts(s, [...contacts, { id: "4", name: "李大同", role_company: "學校 老師", email: "teacher@example.com" }]);
  s = processComposeTurn(s, "已新增");
  assert.equal(s.state, "drafting");
  assert.equal(s.draft.recipient.name, "李大同");
});

test("multiple revision turns update the draft and spoken summary", () => {
  let s = draft();
  const original = s.draft.body;
  s = processComposeTurn(s, "語氣再客氣一點");
  assert.equal(s.draft.tone, "formal");
  assert.notEqual(s.draft.body, original);
  assert.equal(s.spoken_summary.includes("感謝您的時間與協助"), true);

  s = processComposeTurn(s, "主旨改成下週合作會議");
  assert.equal(s.draft.subject, "下週合作會議");
  assert.equal(s.spoken_summary.includes("下週合作會議"), true);

  s = processComposeTurn(s, "改主旨為合作提案確認");
  assert.equal(s.draft.subject, "合作提案確認");

  s = processComposeTurn(s, "加上下週三下午兩點");
  assert.equal(s.draft.body.includes("下週三下午兩點"), true);
  assert.equal(s.spoken_summary.includes("下週三下午兩點"), true);

  s = processComposeTurn(s, "補上請回覆確認");
  assert.equal(s.draft.body.includes("請回覆確認"), true);
  s = processComposeTurn(s, "簡短一點");
  assert.equal(s.draft.tone, "concise");
  assert.equal(s.draft.body.includes("下週三下午兩點"), true);
  s = processComposeTurn(s, "輕鬆一點");
  assert.equal(s.draft.tone, "casual");
  assert.equal(s.state, "drafting");
  assert.equal(s.locked, false);
});

test("spoken and button confirmation lock the draft without sending", () => {
  const tokens = new Set();
  const results = [
    ...["好，就這樣寫", "拍板定案", "確認寄出", "就這樣寄出"].map((phrase) => processComposeTurn(draft(), phrase)),
    finalizeComposeSession(draft(), { userSettings: enabled }),
  ];
  for (const s of results) {
    assert.equal(s.state, "confirmed_ready_to_send");
    assert.equal(s.locked, true);
    assert.match(s.confirmation_token, /^confirm_[a-f0-9]{32}$/);
    assert.equal(s.status_label, "已定案待真實寄信通道送出");
    assert.equal(s.sent, false);
    assert.equal(s.paid_fallback, false);
    tokens.add(s.confirmation_token);

    const edited = processComposeTurn(s, "主旨改成另一個主旨");
    assert.deepEqual(edited.draft, s.draft);
    const repeated = finalizeComposeSession(s, { userSettings: enabled });
    assert.equal(repeated.confirmation_token, s.confirmation_token);
  }
  assert.equal(tokens.size, results.length);

  const unlocked = unlockComposeSession(results[0]);
  assert.equal(unlocked.state, "drafting");
  assert.equal(unlocked.locked, false);
  assert.equal(unlocked.confirmation_token, null);
  assert.equal(processComposeTurn(unlocked, "簡短一點").draft.tone, "concise");
});

test("non-confirmation utterances never finalize", () => {
  for (const phrase of [
    "好", "可以", "嗯", "不要確認寄出", "先不要拍板定案",
    "確認寄出之前先改主旨", "加上確認寄出的時間", "好，就這樣寫嗎？再改一下",
    "重新朗讀", "",
  ]) {
    const s = processComposeTurn(draft(), phrase);
    assert.notEqual(s.state, "confirmed_ready_to_send", phrase);
    assert.equal(s.locked, false, phrase);
    assert.equal(s.confirmation_token, null, phrase);
  }
  assert.notEqual(processComposeTurn(start(), "拍板定案").state, "confirmed_ready_to_send");
});

test("finalization respects disabled compose settings and paid fallback rejection", () => {
  for (const userSettings of [undefined, { allow_compose_send: false }, { allow_compose_send: true, paid_fallback: true }]) {
    const s = finalizeComposeSession(draft(), { userSettings });
    assert.equal(s.state, "drafting");
    assert.equal(s.locked, false);
    assert.equal(s.confirmation_token, null);
    assert.equal(s.error, "COMPOSE_DISABLED");
    assert.equal(s.paid_fallback, false);
  }
  const s = processComposeTurn(draft(), "確認寄出", { userSettings: { allow_compose_send: false } });
  assert.equal(s.locked, false);
});

test("browser speech helpers detect support and handle unavailable APIs", () => {
  const hadWindow = Object.prototype.hasOwnProperty.call(globalThis, "window");
  const previous = globalThis.window;
  try {
    globalThis.window = {};
    assert.equal(isSpeechRecognitionSupported(), false);
    assert.equal(isSpeechSynthesisSupported(), false);
    let error = "";
    const unsupported = createSpeechRecognizer({ onError: (e) => { error = e; } });
    assert.equal(unsupported.start(), false);
    assert.equal(error, "unsupported");
    assert.equal(speakZhTw("測試"), false);
    assert.equal(stopSpeaking(), false);

    let recognition;
    class Recognition {
      constructor() { recognition = this; }
      start() { this.started = true; }
      stop() { this.onend?.(); }
      abort() {}
    }
    const spoken = [];
    let cancelled = 0;
    class Utterance { constructor(text) { this.text = text; } }
    globalThis.window = {
      webkitSpeechRecognition: Recognition,
      SpeechSynthesisUtterance: Utterance,
      speechSynthesis: {
        speak: (u) => spoken.push(u),
        cancel: () => { cancelled += 1; },
        getVoices: () => [],
      },
    };
    const results = [];
    const recognizer = createSpeechRecognizer({ lang: "zh-TW", onResult: (text) => results.push(text) });
    assert.equal(recognizer.start(), true);
    assert.equal(recognition.lang, "zh-TW");
    recognition.onresult({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: "測試語音" } }] });
    assert.deepEqual(results, ["測試語音"]);
    recognizer.stop();
    assert.equal(speakZhTw("朗讀草稿", { muted: true }), false);
    assert.equal(spoken.length, 0);
    assert.equal(speakZhTw("朗讀草稿", { rate: 1.1 }), true);
    assert.equal(spoken[0].lang, "zh-TW");
    assert.equal(spoken[0].rate, 1.1);
    assert.equal(stopSpeaking(), true);
    assert.equal(cancelled > 0, true);
  } finally {
    if (hadWindow) globalThis.window = previous;
    else delete globalThis.window;
  }
});

const fileMeta = (name, size = 1024, type = "") => ({ name, size, type });

test("accepts image, PDF, and MP4 attachments and reads them back", () => {
  const initial = draft();
  const result = addComposeAttachments(initial, [
    fileMeta("demo.png", 2048, "image/png"),
    fileMeta("report.pdf", 4096, "application/pdf"),
    fileMeta("clip.mp4", 2 * 1024 * 1024, "video/mp4"),
  ]);
  assert.deepEqual(result.rejected, []);
  assert.deepEqual(initial.attachments, []);
  let s = result.session;
  assert.deepEqual(s.attachments.map((a) => a.category), ["image", "document", "video"]);
  assert.deepEqual(s.draft.attachments, s.attachments);
  for (const name of ["demo.png", "report.pdf", "clip.mp4"]) assert.equal(s.spoken_summary.includes(name), true);
  assert.equal(s.spoken_summary.includes("另外已附加 3 個檔案"), true);

  s = processComposeTurn(s, "語氣再客氣一點");
  assert.equal(s.draft.attachments.length, 3);
  assert.equal(s.spoken_summary.includes("report.pdf"), true);

  s = removeComposeAttachment(s, s.attachments[0].id);
  assert.deepEqual(s.attachments.map((a) => a.name), ["report.pdf", "clip.mp4"]);
  assert.equal(formatAttachmentSize(2048), "2.0 KB");
  assert.equal(formatAttachmentSize(2 * 1024 * 1024), "2.00 MB");

  const early = addComposeAttachments(start(), [fileMeta("early.pdf", 10, "application/pdf")]).session;
  const later = processComposeTurn(early, "寫信給王小明討論合作");
  assert.equal(later.draft.attachments[0].name, "early.pdf");
  assert.equal(later.spoken_summary.includes("early.pdf"), true);
});

test("rejects dangerous, disguised, and unsupported attachments", () => {
  const names = [
    "run.exe", "run.JS", "disk.iso", "script.ps1", "invoice.pdf.exe",
    "a.scr", "a.bat", "a.vbs", "a.cmd", "a.msi", "a.com", "a.pif",
    "a.hta", "a.docm", "a.xlsm", "invoice.EXE. ", "run.exe.pdf",
  ];
  const result = validateComposeAttachments([], [
    ...names.map((name) => fileMeta(name)),
    fileMeta("fake.pdf", 10, "application/x-msdownload"),
    fileMeta("page.html", 10, "text/html"),
    fileMeta("bad.png", -1, "image/png"),
  ]);
  assert.equal(result.accepted.length, 0);
  assert.equal(result.rejected.length, names.length + 3);
  for (const rejected of result.rejected.slice(0, names.length + 1)) {
    assert.equal(rejected.code, "DANGEROUS_ATTACHMENT", rejected.name);
  }
});

test("enforces a 25 MB total attachment limit", () => {
  const mb = 1024 * 1024;
  assert.equal(MAX_COMPOSE_ATTACHMENT_BYTES, 25 * mb);
  let s = addComposeAttachments(draft(), [fileMeta("first.mp4", 15 * mb, "video/mp4")]).session;
  const rejected = addComposeAttachments(s, [fileMeta("second.mp4", 10 * mb + 1, "video/mp4")]);
  assert.equal(rejected.rejected[0].code, "ATTACHMENT_TOO_LARGE");
  assert.equal(rejected.rejected[0].message.includes("25 MB"), true);
  assert.equal(rejected.session.attachments.length, 1);
  s = addComposeAttachments(s, [fileMeta("exact.pdf", 10 * mb, "application/pdf")]).session;
  assert.equal(s.attachments.length, 2);
  assert.equal(addComposeAttachments(s, [fileMeta("one.txt", 1, "text/plain")]).rejected.length, 1);
});

test("finalization locks attachment metadata until explicit unlock", () => {
  const s = addComposeAttachments(draft(), [
    fileMeta("report.pdf", 100, "application/pdf"),
    fileMeta("demo.png", 200, "image/png"),
  ]).session;
  const locked = finalizeComposeSession(s, { userSettings: enabled });
  assert.equal(locked.state, "confirmed_ready_to_send");
  assert.equal(locked.locked, true);
  assert.deepEqual(locked.draft.attachments, [
    { name: "report.pdf", mime: "application/pdf", size: 100, category: "document" },
    { name: "demo.png", mime: "image/png", size: 200, category: "image" },
  ]);
  assert.equal(Object.isFrozen(locked.draft.attachments), true);
  assert.equal(locked.spoken_summary.includes("report.pdf"), true);

  const added = addComposeAttachments(locked, [fileMeta("other.txt", 1, "text/plain")]);
  assert.equal(added.rejected[0].code, "DRAFT_LOCKED");
  assert.deepEqual(added.session.attachments, locked.attachments);
  assert.deepEqual(removeComposeAttachment(locked, locked.attachments[0].id).attachments, locked.attachments);

  const unlocked = unlockComposeSession(locked);
  const removed = removeComposeAttachment(unlocked, unlocked.attachments[0].id);
  assert.deepEqual(removed.draft.attachments.map((a) => a.name), ["demo.png"]);
});
