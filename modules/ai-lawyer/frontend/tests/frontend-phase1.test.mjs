/**
 * AIVAULT AI Lawyer — Bot 04 Phase 1 automated tests (Node built-in test runner).
 * Run: node --test modules/ai-lawyer/frontend/tests/frontend-phase1.test.mjs
 *
 * These are unit / static checks in Node. They do NOT prove behaviour on real
 * iPhone / iPad Safari or against a live /api/legal backend (REQUIRES TEST).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONTEND = join(HERE, "..");
const ROOT = join(FRONTEND, "..", "..", "..");
const ENTRY = join(ROOT, "ai-lawyer.html");

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const frontendFiles = walk(FRONTEND);
const codeFiles = frontendFiles.filter((f) => /\.(m?js)$/.test(f));

const api = await import("../api/legal-api-client.js");
const registry = await import("../avatar/lawyer-registry.js");
const engine = await import("../avatar/digital-human-engine.js");
const voice = await import("../voice/voice-session-controller.js");
const docs = await import("../document/document-ocr-controller.js");
const gate = await import("../ui/confidentiality-gate.js");
const compat = await import("../utils/device-compat.js");

// ---------------------------------------------------------------- structure
test("required Phase 1 files exist", () => {
  const required = [
    "docs/PHASE1-ARCHITECTURE.md", "api/legal-api-client.js", "avatar/lawyer-registry.js",
    "avatar/digital-human-engine.js", "voice/voice-session-controller.js", "document/document-ocr-controller.js",
    "ui/confidentiality-gate.js", "utils/device-compat.js", "styles/ai-lawyer.css", "app.js",
    "tests/frontend-phase1.test.mjs",
  ];
  for (const r of required) assert.ok(existsSync(join(FRONTEND, r)), `missing ${r}`);
  assert.ok(existsSync(ENTRY), "missing ai-lawyer.html");
});

test("ai-lawyer.html loads only Bot 04 modules and has required UI hooks", () => {
  const html = readFileSync(ENTRY, "utf8");
  assert.match(html, /<script type="module" src="\.\/modules\/ai-lawyer\/frontend\/app\.js"><\/script>/);
  assert.match(html, /modules\/ai-lawyer\/frontend\/styles\/ai-lawyer\.css/);
  for (const id of ["ailDisclosureBanner", "ailAvatarStage", "ailTranscript", "ailStartVoice", "ailInterrupt", "ailOpenCamera", "ailCaptureInput", "ailFileInput", "ailSubmitEvidence", "ailCompatReport"]) {
    assert.ok(html.includes(`id="${id}"`), `entry missing #${id}`);
  }
  assert.match(html, /capture="environment"/);
  assert.match(html, /viewport-fit=cover/);
  const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  for (const s of scripts) assert.ok(s.startsWith("./modules/ai-lawyer/frontend/"), `unexpected external script ${s}`);
});

test("all module imports resolve to existing files", () => {
  for (const f of codeFiles) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(?:import|export)\s[^;]*?from\s+["'](\.[^"']+)["']/g)) {
      const target = join(dirname(f), m[1]);
      assert.ok(existsSync(target), `${relative(ROOT, f)} imports missing ${m[1]}`);
    }
  }
  // vendored three.js referenced by the engine exists in repo (read-only reuse)
  assert.ok(existsSync(join(ROOT, "vendor/three/three.module.js")));
  assert.ok(existsSync(join(ROOT, "vendor/three/examples/jsm/loaders/GLTFLoader.js")));
  assert.ok(existsSync(join(ROOT, "digital-human-real/zh-viseme.js")));
});

// ---------------------------------------------------------------- secrets
test("no hardcoded API keys, JWTs or secrets", () => {
  const patterns = [
    /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/, // JWT
    /sb_(secret|publishable)_[A-Za-z0-9_-]{8,}/,
    /AIza[0-9A-Za-z_-]{20,}/,
    /sk-[A-Za-z0-9]{20,}/,
    /gh[pousr]_[A-Za-z0-9]{20,}/,
    new RegExp("service_" + "role|SERVICE_" + "ROLE_KEY|SUPABASE_" + "SERVICE"),
    /(api[_-]?key|apikey|anon[_-]?key)\s*[:=]\s*["'][A-Za-z0-9._-]{12,}["']/i,
    /Authorization\s*["']?\s*[:=]\s*["']Bearer\s+[A-Za-z0-9._-]{12,}/i,
  ];
  for (const f of [...frontendFiles, ENTRY]) {
    if (/\.(png|jpg|jpeg|webp|glb)$/i.test(f)) continue;
    const src = readFileSync(f, "utf8");
    for (const re of patterns) assert.ok(!re.test(src), `${relative(ROOT, f)} matches secret pattern ${re}`);
  }
});

// ---------------------------------------------------------------- registry
test("lawyer registry: default male lawyer + female slot + extension", () => {
  const def = registry.getDefaultLawyer();
  assert.equal(def.id, "lin-mingyuan");
  assert.equal(def.name, "AIVAULT AI 法律顧問");
  assert.equal(def.title, "法律分析數位人");
  assert.equal(def.gender, "male");
  assert.equal(def.licensedAttorney, false);
  const female = registry.listLawyers().find((p) => p.gender === "female");
  assert.ok(female, "female slot missing");
  registry.registerLawyer({ id: "test-female", name: "測試女律師", gender: "female" });
  assert.equal(registry.getLawyer("test-female").asset.kind, "procedural");
  assert.ok(registry.unregisterLawyer("test-female"));
  assert.throws(() => registry.registerLawyer({ id: "Bad ID", name: "x" }));
  assert.deepEqual(registry.resolveMorphTargets(def, "eyeBlinkLeft"), ["eyeBlinkLeft"]);
  assert.ok(registry.resolveMorphTargets({ asset: { morphPreset: "aivaultHeadRig" } }, "jawOpen").length >= 1);
});

// ---------------------------------------------------------------- avatar logic
test("viseme timeline from text covers Chinese and Latin and ends in silence", () => {
  const tl = engine.textToVisemeTimeline("您好，contract。");
  assert.ok(tl.items.length >= 5);
  assert.equal(tl.items[tl.items.length - 1].v, "sil");
  for (const it of tl.items) assert.ok(engine.VISEME_SHAPES[it.v], `unknown viseme ${it.v}`);
  assert.equal(engine.visemeAt(tl, -1), "sil");
  assert.ok(tl.duration > 0);
});

test("expression detection", () => {
  assert.equal(engine.detectExpression("您好，很高興為您服務"), "smile");
  assert.equal(engine.detectExpression("請注意訴訟期限的風險"), "serious");
  assert.equal(engine.detectExpression("今天天氣"), "neutral");
});

// ---------------------------------------------------------------- voice
test("voice state machine transitions", () => {
  assert.ok(voice.canTransition("idle", "listening"));
  assert.ok(voice.canTransition("ai_speaking", "listening"));
  assert.ok(!voice.canTransition("idle", "ai_speaking"));
});

test("VAD detects sustained speech and end after hangover", () => {
  const vad = new voice.VoiceActivityDetector({ threshold: 0.03, minSpeechMs: 200, hangoverMs: 500, adaptive: false });
  assert.equal(vad.update(0.001, 0).active, false);
  assert.equal(vad.update(0.2, 100).started, false);
  assert.equal(vad.update(0.2, 350).started, true);
  assert.equal(vad.update(0.2, 500).active, true);
  assert.equal(vad.update(0.001, 700).active, true);
  const end = vad.update(0.001, 1100);
  assert.equal(end.ended, true);
  const silence = new Uint8Array(256).fill(128);
  assert.equal(voice.VoiceActivityDetector.rms(silence), 0);
});

function mockFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return handler(url, init);
  };
  fn.calls = calls;
  return fn;
}
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("voice controller: barge-in aborts pending reply and returns to listening", async () => {
  let aborted = false;
  const fetchImpl = mockFetch((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener("abort", () => { aborted = true; const e = new Error("aborted"); e.name = "AbortError"; reject(e); });
  }));
  const client = api.createLegalApiClient({ fetchImpl });
  const avatarCalls = [];
  const avatar = { setMode() {}, attachAnalyser() {}, stopSpeaking() { avatarCalls.push("stopSpeaking"); }, speakText() {} };
  const vc = new voice.VoiceSessionController({ api: client, avatar, isConsentGranted: () => true });
  vc.state = "listening";
  vc.caseId = "case-1";
  const p = vc.sendUserText("我想詢問租約問題");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(vc.state, "thinking");
  const did = vc.bargeIn("test");
  await p;
  assert.equal(did, true);
  assert.equal(aborted, true);
  assert.equal(vc.state, "listening");
  assert.ok(avatarCalls.includes("stopSpeaking"));
  assert.equal(vc.transcript[0].role, "user");
});

test("voice controller refuses to start without consent", async () => {
  const vc = new voice.VoiceSessionController({ api: null, isConsentGranted: () => false });
  await assert.rejects(() => vc.start(), /機密告知/);
});

test("voice controller reports backend unavailable without fabricating a reply", async () => {
  const client = api.createLegalApiClient({ fetchImpl: mockFetch(() => jsonResponse({ error: "not found" }, 404)) });
  const vc = new voice.VoiceSessionController({ api: client, isConsentGranted: () => true });
  vc.state = "listening";
  await vc.sendUserText("測試");
  assert.ok(!vc.transcript.some((t) => t.role === "assistant"), "must not invent assistant reply");
  assert.ok(vc.transcript.some((t) => t.role === "system" && /無法回應/.test(t.text)));
});

// ---------------------------------------------------------------- api client
test("API client targets unified /api/legal/* endpoints with JSON body", async () => {
  const fetchImpl = mockFetch(() => jsonResponse({ ok: true, case_id: "c1" }));
  const client = api.createLegalApiClient({ fetchImpl, transport: "direct" });
  await client.health();
  await client.intake({ message: "案情" });
  await client.voiceSession({ action: "start" });
  await client.submitEvidence({ pages: [] });
  await client.getCase("a b");
  assert.deepEqual(fetchImpl.calls.map((c) => c.url), [
    "/api/legal/health", "/api/legal/intake", "/api/legal/voice-session", "/api/legal/evidence", "/api/legal/cases/a%20b",
  ]);
  const intakeBody = JSON.parse(fetchImpl.calls[1].init.body);
  assert.equal(intakeBody.message, "案情");
  for (const c of fetchImpl.calls) {
    const keys = Object.keys(c.init.headers).map((k) => k.toLowerCase());
    assert.ok(!keys.includes("authorization"), "no auth header unless host supplies one");
    assert.ok(!keys.includes("apikey"));
  }
});

test("API client structured errors", async () => {
  const c404 = api.createLegalApiClient({ fetchImpl: mockFetch(() => jsonResponse({}, 404)) });
  await assert.rejects(() => c404.health(), (e) => e instanceof api.LegalApiError && e.code === "NOT_FOUND" && e.status === 404);
  const cNet = api.createLegalApiClient({ fetchImpl: mockFetch(() => { throw new TypeError("Failed to fetch"); }) });
  await assert.rejects(() => cNet.health(), (e) => e.code === "NETWORK" && e.retryable === true);
  await assert.rejects(() => c404.intake({ message: "" }), (e) => e.code === "BAD_REQUEST");
  await assert.rejects(() => c404.submitEvidence({}), (e) => e.code === "BAD_REQUEST");
});

test("API client honours external AbortSignal and abortAll", async () => {
  const fetchImpl = mockFetch((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); });
  }));
  const client = api.createLegalApiClient({ fetchImpl });
  const ac = new AbortController();
  const p1 = client.voiceSession({ action: "user_text" }, { signal: ac.signal });
  const p2 = client.health();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(client.inflightCount, 2);
  ac.abort();
  client.abortAll();
  await assert.rejects(() => p1, (e) => e.code === "ABORTED");
  await assert.rejects(() => p2, (e) => e.code === "ABORTED");
  assert.equal(client.inflightCount, 0);
});

test("API client timeout produces TIMEOUT", async () => {
  const fetchImpl = mockFetch((url, init) => new Promise((resolve, reject) => {
    init.signal.addEventListener("abort", () => { const e = new Error("aborted"); e.name = "AbortError"; reject(e); });
  }));
  const client = api.createLegalApiClient({ fetchImpl, timeoutMs: 30 });
  await assert.rejects(() => client.health(), (e) => e.code === "TIMEOUT");
});

// ---------------------------------------------------------------- documents
test("document kind detection and citations keep page numbers", () => {
  assert.equal(docs.detectKind({ type: "application/pdf", name: "a.pdf" }), "pdf");
  assert.equal(docs.detectKind({ type: "", name: "合約.PDF" }), "pdf");
  assert.equal(docs.detectKind({ type: "image/heic", name: "IMG_0001.HEIC" }), "image");
  assert.equal(docs.detectKind({ type: "text/plain", name: "a.txt" }), "unsupported");
  assert.equal(docs.citationFor("租賃合約.pdf", 3), "「租賃合約.pdf」第 3 頁");
});

test("evidence package preserves original metadata, per-page text and citations", () => {
  const d = {
    id: "doc-1", kind: "pdf",
    meta: { name: "合約.pdf", size: 1234, type: "application/pdf", lastModified: 1700000000000, sha256: "abc" },
    pages: [
      { pageNumber: 1, text: "第一頁", source: "pdf-text" },
      { pageNumber: 2, text: "第二頁", source: "ocr", confidence: 0.88 },
    ],
  };
  const pkg = docs.buildEvidencePackage({ caseId: "c9", documents: [d] });
  assert.equal(pkg.case_id, "c9");
  assert.equal(pkg.documents[0].file.sha256, "abc");
  assert.equal(pkg.documents[0].page_count, 2);
  assert.equal(pkg.documents[0].pages[1].page_number, 2);
  assert.equal(pkg.documents[0].pages[1].citation, "「合約.pdf」第 2 頁");
  assert.equal(pkg.citations.length, 2);
});

test("OCR libraries are pinned open-source CDN builds (PDF.js, Tesseract.js chi_tra+eng)", () => {
  assert.match(docs.PDFJS_URL, /pdfjs-dist@\d+\.\d+\.\d+/);
  assert.match(docs.TESSERACT_URL, /tesseract\.js@\d+\.\d+\.\d+/);
  const src = readFileSync(join(FRONTEND, "document/document-ocr-controller.js"), "utf8");
  assert.match(src, /chi_tra\+eng/);
  assert.match(src, /facingMode: \{ ideal: facingMode \}/);
});

// ---------------------------------------------------------------- consent
test("confidentiality disclosure covers recording, camera, confidential data, non-licensed lawyer, human review", () => {
  const ids = gate.DISCLOSURE_ITEMS.map((d) => d.id);
  for (const id of ["recording", "camera", "confidential", "not-lawyer", "human-review"]) assert.ok(ids.includes(id), id);
  const all = gate.DISCLOSURE_ITEMS.map((d) => d.title + d.text).join("\n");
  assert.match(all, /非持牌律師/);
  assert.match(all, /人工覆核/);
  const g = new gate.ConfidentialityGate({});
  assert.equal(g.isGranted(), false);
  g.accept();
  assert.equal(g.isGranted(), true);
  assert.equal(g.getConsentRecord().version, gate.CONSENT_VERSION);
  g.revoke();
  assert.equal(g.isGranted(), false);
  const html = readFileSync(ENTRY, "utf8");
  assert.match(html, /非持牌律師/);
  assert.match(html, /需人工覆核/);
});

// ---------------------------------------------------------------- compat
test("device detection: iPhone, iPadOS desktop-UA, Android, desktop", () => {
  const mk = (ua, platform = "", maxTouchPoints = 0) => ({ navigator: { userAgent: ua, platform, maxTouchPoints }, window: {}, document: null });
  const iphone = compat.detectPlatform(mk("Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1", "iPhone", 5));
  assert.equal(iphone.deviceClass, "iphone"); assert.equal(iphone.isSafari, true); assert.equal(iphone.osVersion, 17.5);
  const ipad = compat.detectPlatform(mk("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15", "MacIntel", 5));
  assert.equal(ipad.isIPad, true); assert.equal(ipad.deviceClass, "ipad");
  const android = compat.detectPlatform(mk("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36", "Linux armv8l", 5));
  assert.equal(android.deviceClass, "android-phone");
  const desktop = compat.detectPlatform(mk("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Win32", 0));
  assert.equal(desktop.deviceClass, "desktop");
});

test("capability report recommends fallbacks and marks verification as REQUIRES TEST", () => {
  const rep = compat.getCapabilityReport({ navigator: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1" }, window: {}, document: null });
  assert.equal(rep.strategy.avatarRenderer, "canvas2d");
  assert.match(rep.verification, /REQUIRES TEST/);
  assert.ok(rep.notes.some((n) => /iOS/.test(n)));
});

// ---------------------------------------------------------------- docs
test("architecture doc contains inventory, stack, compatibility matrix and test plan", () => {
  const md = readFileSync(join(FRONTEND, "docs/PHASE1-ARCHITECTURE.md"), "utf8");
  for (const s of ["盤點", "技術", "iPhone", "iPad", "REQUIRES TEST", "測試計畫", "/api/legal/voice-session", "/api/legal/evidence"]) assert.ok(md.includes(s), `doc missing ${s}`);
});
