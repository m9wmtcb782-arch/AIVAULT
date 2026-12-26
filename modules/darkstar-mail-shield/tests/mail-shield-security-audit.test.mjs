import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function productionFiles(dir = ROOT, includeTests = false) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if ((entry.name === "tests" && !includeTests) || entry.name === "node_modules") continue;
      files.push(...productionFiles(full, includeTests));
    } else if (entry.isFile() && /\.(mjs|js|html)$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files.sort();
}

const FILES = productionFiles();

function scan(patterns, files = FILES) {
  const findings = [];
  for (const file of files) {
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, index) => {
      for (const [label, pattern] of patterns) {
        const found = typeof pattern === "string" ? line.includes(pattern) : pattern.test(line);
        if (found) findings.push(path.relative(ROOT, file) + ":" + (index + 1) + " " + label);
      }
    });
  }
  return findings;
}

test("production files contain no unsafe DOM or dynamic code execution sinks", () => {
  assert.ok(FILES.length > 0);
  const sinks = ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "new Function("];
  assert.deepEqual(scan(sinks.map((s) => [s, s])), []);
});

test("module files contain no external CDN links", () => {
  const cdns = [
    "https://cdn.", "unpkg.com", "jsdelivr.net", "fonts.googleapis.com",
    "fonts.gstatic.com", "cdnjs.cloudflare.com", "esm.sh", "skypack.dev",
  ];
  // This audit file necessarily lists the forbidden CDN names.
  const self = fileURLToPath(import.meta.url);
  const files = productionFiles(ROOT, true).filter((file) => file !== self);
  assert.deepEqual(scan(cdns.map((s) => [s, s]), files), []);
});

test("production files contain no hardcoded secrets or API keys", () => {
  const patterns = [
    ["Google API key", /AIza[0-9A-Za-z_-]{20,}/],
    ["Groq API key", /gsk_[0-9A-Za-z]{16,}/],
    ["secret key", /sk-[0-9A-Za-z]{20,}/],
    ["GitHub token", /ghp_[0-9A-Za-z]{20,}/],
    ["Supabase secret", /sb_secret_[0-9A-Za-z_-]{10,}/],
    ["JWT", /eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}/],
  ];
  // Report locations only, never the matching secret itself.
  assert.deepEqual(scan(patterns), []);
});

const KEY_EXPORTS = {
  "classifier-engine.mjs": ["classifyEmail"],
  "contacts-store.mjs": ["listContacts", "exportContactsBackup"],
  "draft-handoff.mjs": ["buildMailtoUrl", "buildEmlFile"],
  "draft-history-store.mjs": ["saveDraftHistoryRecord", "listDraftHistory"],
  "gemini-live-compose-adapter.mjs": ["createGeminiLiveComposeAdapter"],
  "imap-shield-bridge.mjs": ["runImapShieldScan"],
  "intercept-export.mjs": ["buildInterceptedCsv"],
  "report-loader.mjs": ["exportFeedbackBackup"],
  "semantic-analyzer.mjs": ["analyzeEmailSemantics"],
  "shield-scan-cli.mjs": ["parseCliArgs"],
  "templates-signature-store.mjs": ["getSignatureConfig", "listEmailTemplates"],
  "voice-compose-controller.mjs": ["createVoiceComposeSession"],
  "weekly-digest.mjs": ["buildDarkstarWeeklyDigest"],
};

async function offline(fn) {
  const originalFetch = globalThis.fetch;
  const originalWebSocket = globalThis.WebSocket;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error("Network access is disabled during the security audit.");
  };
  globalThis.WebSocket = class {
    constructor() {
      calls += 1;
      throw new Error("Network access is disabled during the security audit.");
    }
  };
  try {
    const result = await fn();
    assert.equal(calls, 0, "offline audit attempted network access");
    return result;
  } finally {
    globalThis.fetch = originalFetch;
    if (originalWebSocket === undefined) delete globalThis.WebSocket;
    else globalThis.WebSocket = originalWebSocket;
  }
}

async function load(name) {
  return import(pathToFileURL(path.join(ROOT, name)).href);
}

function assertNoPaidFallback(value, label, seen = new Set()) {
  if (!value || typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (key === "paid_fallback") assert.equal(child, false, label + " has an invalid paid_fallback value");
    assertNoPaidFallback(child, label, seen);
  }
}

function assertFree(value, label) {
  assert.ok(value && typeof value === "object", label + " returned no result");
  assert.equal(value.paid_fallback, false, label);
  assertNoPaidFallback(value, label);
}

test("all ES modules import cleanly and expose expected exports", async () => {
  await offline(async () => {
    const modules = FILES.filter((f) => f.endsWith(".mjs"));
    for (const name of Object.keys(KEY_EXPORTS)) {
      assert.ok(modules.includes(path.join(ROOT, name)), "missing module " + name);
    }
    for (const file of modules) {
      const name = path.relative(ROOT, file).split(path.sep).join("/");
      const mod = await import(pathToFileURL(file).href);
      assert.ok(Object.keys(mod).length > 0, name + " has no exports");
      for (const key of KEY_EXPORTS[name] || []) {
        assert.equal(typeof mod[key], "function", name + " missing export " + key);
      }
      if ("paid_fallback" in mod) assert.equal(mod.paid_fallback, false, name);
    }
  });
});

test("core operations remain offline and never enable paid fallback", async () => {
  await offline(async () => {
    const classifier = await load("classifier-engine.mjs");
    const semantic = await load("semantic-analyzer.mjs");
    const gemini = await load("gemini-live-compose-adapter.mjs");
    const weekly = await load("weekly-digest.mjs");
    const handoff = await load("draft-handoff.mjs");
    const reports = await load("report-loader.mjs");
    const contacts = await load("contacts-store.mjs");

    const email = { from: "sender@example.com", subject: "會議通知", body: "明天下午開會。" };
    assertFree(classifier.classifyEmail(email), "classifier");

    const analysis = await semantic.analyzeEmailSemantics(email);
    assertFree(analysis, "semantic analyzer");
    assert.equal(analysis.mode, "rule_only_fallback");
    assert.equal(analysis.reason, "missing_api_key");

    const adapter = gemini.createGeminiLiveComposeAdapter({ userId: "audit-user" });
    try {
      const connected = await adapter.connect();
      assertFree(connected, "Gemini Live adapter");
      assert.equal(connected.ok, false);
      assert.equal(connected.code, "GEMINI_LIVE_NOT_CONFIGURED");
      assertFree(adapter.getSession(), "Gemini Live session");
    } finally {
      adapter.close();
    }

    assertFree(weekly.buildDarkstarWeeklyDigest([]), "weekly digest");

    const draft = {
      state: "confirmed_ready_to_send",
      locked: true,
      confirmation_token: "confirm_audit_local",
      recipient: { name: "測試收件者", email: "recipient@example.com" },
      subject: "測試主旨",
      body: "測試內文",
      attachments: [],
    };
    const mailto = handoff.buildMailtoUrl(draft);
    const eml = handoff.buildEmlFile(draft);
    assert.equal(mailto.ok, true);
    assert.equal(eml.ok, true);
    assertFree(mailto, "mailto");
    assertFree(eml, "EML");
    assert.equal(handoff.buildMailtoUrl({ ...draft, locked: false }).code, "DRAFT_NOT_CONFIRMED");

    const feedback = reports.exportFeedbackBackup("audit-user", {});
    assertFree(feedback, "feedback backup");

    const data = new Map();
    const storage = {
      getItem: (key) => data.has(key) ? data.get(key) : null,
      setItem: (key, value) => data.set(key, String(value)),
    };
    contacts.addContact("audit-user", {
      name: "測試聯絡人", role_company: "測試公司", email: "contact@example.com",
    }, storage);
    const backup = contacts.exportContactsBackup("audit-user", storage);
    assertFree(backup, "contacts backup");
    assert.equal(backup.contacts.length, 1);
  });
});

test("all local relative references in the mail shield page exist", () => {
  const html = fs.readFileSync(path.join(ROOT, "mail-shield-page.html"), "utf8");
  const references = [];
  const attribute = /(?:^|\s)(src|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  for (const match of html.matchAll(attribute)) {
    const value = (match[2] ?? match[3] ?? match[4] ?? "").trim();
    if (!value) continue;
    if (/^(?:https?:|mailto:|#|data:)/i.test(value)) continue;
    references.push(value);
  }
  assert.ok(references.length > 0, "no local references found");
  for (const reference of references) {
    assert.equal(/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(reference), false, "unexpected external reference: " + reference);
    const clean = reference.split(/[?#]/, 1)[0];
    if (!clean) continue;
    const target = path.resolve(ROOT, decodeURIComponent(clean));
    assert.ok(fs.existsSync(target) && fs.statSync(target).isFile(), "missing local reference: " + reference);
  }
});
