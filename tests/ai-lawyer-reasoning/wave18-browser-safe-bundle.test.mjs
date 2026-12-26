/** Wave 18：瀏覽器可用純規則離線組合。相依樹掃描、與 Node 版逐項比對、純 JS SHA-256 比對。全部為合成測試資料。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import * as bundle from "../../modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs";
import * as nodeFees from "../../modules/ai-lawyer/reasoning/rules/tw-court-fee-estimator.mjs";
import * as nodePeriods from "../../modules/ai-lawyer/reasoning/rules/tw-statutory-periods.mjs";
import * as nodeVerifier from "../../modules/ai-lawyer/reasoning/rules/statute-snapshot-verifier.mjs";
import * as nodeTimeline from "../../modules/ai-lawyer/reasoning/analysis/timeline-consistency.mjs";
import { TW_DOCUMENT_TEMPLATE_IDS } from "../../modules/ai-lawyer/reasoning/templates/tw-legal-documents.mjs";
import { syntheticCase } from "./helpers.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const entry = path.resolve(here, "../../modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs");
const J = (x) => JSON.stringify(x);
async function blocked(fn) { const o = globalThis.fetch; let n = 0; globalThis.fetch = () => { n++; throw new Error("blocked"); }; try { const r = await fn(); return { r, n }; } finally { globalThis.fetch = o; } }

function staticSpecifiers(src) {
  const specs = [];
  const re = /(?:^|[\s;}])(?:import|export)\s+(?:[^'";]*?\s+from\s+)?["']([^"']+)["']|\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = re.exec(src))) specs.push(m[1] || m[2]);
  return specs;
}

function dependencyGraph(start) {
  const seen = new Set();
  const stack = [start];
  const specs = [];
  const dynamicExpr = [];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = fs.readFileSync(f, "utf8");
    for (const s of staticSpecifiers(src)) {
      specs.push({ file: f, spec: s });
      if (s.startsWith("./" ) || s.startsWith("../")) stack.push(path.resolve(path.dirname(f), s));
    }
    for (const d of src.matchAll(/\bimport\s*\(\s*([^"'\s)])/g)) dynamicExpr.push({ file: f, expr: d[0] });
  }
  return { files: [...seen].sort(), specs, dynamicExpr };
}

test("[scan] 從 offline-rule-bundle.mjs 出發的遞迴相依樹：0 個 node:*、0 個 bare specifier、0 個 require／process／Buffer", () => {
  const g = dependencyGraph(entry);
  assert.ok(g.files.length >= 16, "files=" + g.files.length);
  const nodeImports = g.specs.filter((s) => s.spec.startsWith("node:"));
  const bare = g.specs.filter((s) => !(s.spec.startsWith("./" ) || s.spec.startsWith("../")));
  assert.deepEqual(nodeImports, []);
  assert.deepEqual(bare, []);
  assert.deepEqual(g.dynamicExpr, []);
  for (const s of g.specs) assert.ok(s.spec.endsWith(".mjs"), s.spec);
  for (const f of g.files) {
    const src = fs.readFileSync(f, "utf8");
    assert.equal(/\brequire\s*\(/.test(src), false, "require in " + f);
    assert.equal(/\bprocess\s*\.\s*(env|argv|cwd|exit)/.test(src), false, "process in " + f);
    assert.equal(/\bBuffer\s*(\.|\()/.test(src), false, "Buffer in " + f);
    assert.equal(/from\s*["']node:/.test(src) || /import\s*\(\s*["']node:/.test(src), false, "node import in " + f);
    assert.equal(/\bfetch\s*\(/.test(src), false, "fetch in " + f);
  }
  // 相依樹不包含任何 Node 版核驗器。
  assert.equal(g.files.some((f) => f.endsWith("/rules/statute-snapshot-verifier.mjs")), false);
  assert.equal(bundle.BROWSER_OFFLINE_BUNDLE_META.browser_safe, true);
  assert.equal(bundle.BROWSER_OFFLINE_BUNDLE_META.node_builtin_imports, 0);
  assert.equal(bundle.BROWSER_OFFLINE_BUNDLE_META.capabilities.length, 9);
});

function snapshot(targets) {
  const canon = (v) => Array.isArray(v) ? "[" + v.map(canon).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v);
  const s = {
    snapshot_version: "synthetic",
    articles: targets.map((t) => {
      const c = "合成條文 " + t.pcode + " " + t.article_no;
      const url = "https://example.invalid/LawAll.aspx?pcode=" + t.pcode;
      return { pcode: t.pcode, LawURL: url, source_url: url, article_no: t.article_no, article_key: t.article_no, article_content: c, content_sha256: createHash("sha256").update(c, "utf8").digest("hex") };
    }),
  };
  s.snapshot_sha256 = createHash("sha256").update(canon(s), "utf8").digest("hex");
  return s;
}

test("[sha256] 純 JS 與 crypto.subtle 的 SHA-256 與 node:crypto 逐位元相同", async () => {
  const samples = ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(57), "a".repeat(63), "a".repeat(64), "a".repeat(65), "a".repeat(119), "a".repeat(100000),
    "民法第 125 條：請求權，因十五年間不行使而消滅。但法律所定期間較短者，依其規定。", "臺灣訴訟實務：押金、違約金、調解——「引號」與全形空白　。", "emoji 😀🇹🇼", "line1\r\nline2\n"];
  for (const s of samples) {
    const n = createHash("sha256").update(s, "utf8").digest("hex");
    assert.equal(bundle.sha256Hex(s), n, "len " + s.length);
    assert.equal(await bundle.sha256HexSubtle(s), n, "subtle len " + s.length);
  }
  const bytes = new TextEncoder().encode("位元組輸入");
  assert.equal(bundle.sha256Hex(bytes), createHash("sha256").update(bytes).digest("hex"));
  // 沒有 crypto.subtle 時退回純 JS。
  const orig = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  try {
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
    assert.equal(await bundle.sha256HexSubtle("退回測試"), createHash("sha256").update("退回測試", "utf8").digest("hex"));
  } finally {
    if (orig) Object.defineProperty(globalThis, "crypto", orig);
  }
});

test("[parity] 6 種費用程序、期間計算、時間軸與快照核驗，瀏覽器版與 Node 版結果完全相同", async () => {
  const { n } = await blocked(async () => {
    const e = bundle.createBrowserOfflineRuleEngine();
    assert.ok(Object.isFrozen(e));
    const feeSnap = snapshot(Object.values(nodeVerifier.FEE_PROCEDURE_STATUTE_ARTICLES).map((m) => ({ pcode: m.pcode, article_no: m.articles[0] })));
    const tamperedFee = structuredClone(feeSnap);
    tamperedFee.articles[0].article_content = "X" + tamperedFee.articles[0].article_content.slice(1);
    for (const amount of [0, 9999, 100000, 300000, 999999, 1000000, 5000000, 10000000, 123456789]) {
      for (const opts of [{}, { verified_statute_snapshot: feeSnap }, { verified_statute_snapshot: tamperedFee }, { jurisdiction: "US" }]) {
        const input = { claim_amount_twd: amount, jurisdiction: opts.jurisdiction ?? "TW" };
        assert.equal(J(e.estimateCourtFee(input, opts)), J(nodeFees.estimateTwCourtFees(input, opts)), "fee " + amount);
      }
    }
    const ok = e.estimateCourtFee({ claim_amount_twd: 300000 }, { verified_statute_snapshot: feeSnap });
    for (const p of Object.values(ok.procedures)) assert.equal(p.statute_text_pending_bot02, false);
    const bad = e.estimateCourtFee({ claim_amount_twd: 300000 }, { verified_statute_snapshot: tamperedFee });
    assert.equal(bad.procedures.civil_first_instance.statute_text_pending_bot02, true);
    assert.equal(bad.procedures.civil_first_instance.verification_failure_reason, "SHA256_MISMATCH");

    const periodSnap = snapshot(nodeVerifier.PERIOD_TARGET_STATUTE_ARTICLES);
    const tamperedPeriod = structuredClone(periodSnap);
    const i = tamperedPeriod.articles.findIndex((a) => a.article_key === "440");
    tamperedPeriod.articles[i].article_content += "。";
    const dates = { start_date: "2025-01-10", knowledge_date: "2025-02-01", act_date: "2025-01-15", service_date: "2026-01-31" };
    for (const rule of [...nodePeriods.TW_STATUTORY_PERIOD_RULE_IDS, "unknown_rule"]) {
      for (const opts of [{}, { as_of_date: "2026-02-10" }, { verified_period_snapshot: periodSnap }, { verified_period_snapshot: tamperedPeriod }, { jurisdiction: "JP" }]) {
        assert.equal(J(e.calculateStatutoryPeriod(rule, dates, opts)), J(nodePeriods.calculateTwStatutoryPeriod(rule, dates, opts)), rule);
      }
    }
    const reqs = nodePeriods.TW_STATUTORY_PERIOD_RULE_IDS.map((rule_id) => ({ rule_id, dates }));
    assert.equal(J(e.calculateStatutoryPeriods(reqs, { verified_period_snapshot: periodSnap })), J(nodePeriods.calculateTwStatutoryPeriods(reqs, { verified_period_snapshot: periodSnap })));
    assert.equal(e.calculateStatutoryPeriod("civil_appeal_20d", dates, { verified_period_snapshot: periodSnap }).statute_text_pending_bot02, false);
    assert.equal(e.calculateStatutoryPeriod("civil_appeal_20d", dates, { verified_period_snapshot: tamperedPeriod }).verification_failure_reason, "SHA256_MISMATCH");

    for (const s of [feeSnap, tamperedFee, periodSnap, tamperedPeriod, null, { foo: 1 }]) assert.equal(J(e.verifyStatuteSnapshot(s)), J(nodeVerifier.verifyStatuteSnapshot(s)));
    assert.equal(J(bundle.verifyStatuteSnapshotBrowser(periodSnap)), J(nodeVerifier.verifyStatuteSnapshot(periodSnap)));

    const tl = { jurisdiction: "TW", facts: [{ id: "f1", statement: "簽約（合成）", date: "2025-03-01" }, { id: "f2", statement: "交屋（合成）", date: "2025-01-01" }, { id: "f3", statement: "缺日期（合成）" }], timeline: [{ event_id: "t1", date: "2025-02-01", description: "通知（合成）" }], statutory_period_requests: [{ rule_id: "civil_appeal_20d", dates: { service_date: "2026-01-05" } }] };
    for (const o of [{}, { as_of_date: "2026-01-20" }, { jurisdiction: "US" }]) assert.equal(J(e.checkTimelineConsistency(tl, o)), J(nodeTimeline.analyzeTimelineConsistency(tl, o)));
  });
  assert.equal(n, 0);
});

const guard = (label, r) => {
  const s = J(r);
  assert.ok(s.includes("RULE_ONLY") || s.includes("STRUCTURAL_OFFLINE"), label + " execution");
  assert.equal(/勝訴率\s*[:：]?\s*\d|"win_probability":\s*\d|"win_rate":\s*\d/.test(s), false, label + " win rate");
};

test("[capabilities] 9 類爭點、契約紅旗、對造書狀、開庭演練、文書匯出、5 法域聲明，fetch 封鎖 0 次", async () => {
  const { r, n } = await blocked(async () => {
    const e = bundle.createBrowserOfflineRuleEngine();
    const c = syntheticCase();
    const tax = ["押金沒有返還", "車禍受傷求償", "網購商品瑕疵退貨", "借錢不還本票", "被資遣沒給資遣費加班費", "網路上被誹謗", "被詐騙匯款到人頭帳戶", "離婚監護權扶養費", "供貨契約遲延交貨違約金"].map((q) => e.classifyIssueTaxonomy(q));
    const contract = e.reviewContractRedFlags("乙方拋棄一切先訴抗辯權。違約金為合約總額之三倍。甲方得隨時片面終止本契約。");
    const brief = e.analyzeOpponentBrief({ brief_type: "answer", brief_text: "答辯狀：被告否認原告主張。依民法第179條，原告請求無理由。" });
    const drill = e.generateHearingDrill(c);
    const docs = TW_DOCUMENT_TEMPLATE_IDS.map((id) => {
      const d = e.renderLegalDocumentTemplate(c, { document_type: id });
      return { d, x: e.exportLegalDocument(d) };
    });
    const disc = ["TW", "US", "JP", "EU", "SG"].map((j) => e.getLegalDisclaimers(j));
    return { tax, contract, brief, drill, docs, disc, list: e.listIssueTaxonomies() };
  });
  assert.equal(n, 0);
  assert.equal(r.list.count, 9);
  assert.equal(new Set(r.tax.map((t) => t.best_match && t.best_match.case_type_id)).size, 9);
  assert.ok(bundle.TW_CONTRACT_REDFLAG_RULE_IDS.length === 10);
  assert.ok(J(r.contract).includes("REQUIRES REVIEW"));
  assert.deepEqual(r.drill.roles_covered, ["judge", "prosecutor", "mediator", "opposing_counsel"]);
  assert.equal(r.docs.length, 5);
  for (const { d, x } of r.docs) {
    assert.ok(d.template_id);
    for (const k of ["markdown", "plain_text", "print_structure"]) assert.ok(x[k], d.template_id + " " + k);
    assert.ok(x.markdown.includes("非持牌律師") || x.markdown.includes("持牌律師"), d.template_id);
    assert.equal(x.execution_status, "RULE_ONLY");
    assert.equal(x.verification_status, "REQUIRES REVIEW");
  }
  for (const d of r.disc) assert.ok(d.not_licensed_attorney_disclaimer);
  assert.equal(new Set(r.disc.map((d) => d.jurisdiction)).size, 5);
  for (const [k, v] of Object.entries({ contract: r.contract, brief: r.brief, drill: r.drill })) guard(k, v);
  for (const t of r.tax) guard("tax", t);
});
