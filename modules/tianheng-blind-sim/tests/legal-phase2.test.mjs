// 天衡第二階段 A–I 測試：node --test tests/legal-phase2.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadLawSet, findArticle, articleRecord, traceSource, sourceRef, sha256Hex } from '../src/legal-source.mjs';
import { interpretArticle } from '../src/legal-interpretation.mjs';
import { subsume } from '../src/legal-subsumption.mjs';
import { ELEMENT_MAPS, TEST_ARTICLES } from '../src/legal-elements.mjs';
import { analyzeAuditLiability, ARTICLE10_SCENARIOS } from '../src/audit-liability.mjs';
import { buildLegalAnalysis, articleTestFacts, LEGAL_CHAPTERS } from '../src/legal-report.mjs';
import { buildReportHtml } from '../src/pdf-report.mjs';
import { runAcceptanceChecks } from '../src/legal-acceptance.mjs';

const lawSet = await loadLawSet();
const law = lawSet.primary;
const REQUIRED = ['1', '2', '10', '14', '15', '16', '40', '41', '42', '65', '67', '69', '71', '72'];

test('A 法條來源：審計法條文來自全國法規資料庫，含網址、抓取時間、SHA-256 且雜湊可重算', async () => {
  assert.equal(law.name, '審計法');
  assert.match(law.source.law_all_url, /^https:\/\/law\.moj\.gov\.tw\/LawClass\/LawAll\.aspx\?pcode=U0010001$/);
  for (const no of REQUIRED) {
    const a = findArticle(law, no);
    assert.ok(a && a.text.length > 5, '缺第' + no + '條');
    assert.match(a.source_url, /law\.moj\.gov\.tw\/LawClass\/LawSingle\.aspx\?pcode=U0010001&flno=/);
    assert.ok(a.fetched_at);
    assert.equal(await sha256Hex(a.text), a.sha256);
  }
  assert.equal(findArticle(law, '10').text, '審計人員依法獨立行使其審計職權，不受干涉。');
});

test('B 法條版本：沿革、歷史版本比較、適用期間、生效日推定與刪除提示', () => {
  assert.equal(law.latest_amendment_date.iso, '2015-12-09');
  assert.equal(law.promulgation_date.iso, '1925-11-28');
  const r41 = articleRecord(lawSet, 'audit-act', '41');
  const ch = r41.history.comparisons.find((c) => c.changed);
  assert.ok(ch && ch.to === '2015-12-09', '第41條應於 2015-12-09 版變動');
  assert.ok(ch.diff.some((d) => d.type === 'added' && d.text.includes('應評核')));
  assert.equal(r41.applicable_period.from, '2015-12-09');
  const r10 = articleRecord(lawSet, 'audit-act', '10');
  assert.equal(r10.applicable_period.status, 'NOT VERIFIED', '第10條起點早於已抓取版本，應標 NOT VERIFIED');
  assert.equal(r10.effective_date.value, '2015-12-11');
  assert.match(r10.effective_date.status, /DERIVED/);
  const r38 = articleRecord(lawSet, 'audit-act', '38');
  assert.ok(r38.warnings.some((w) => /已刪除/.test(w.text)));
  assert.ok(r10.history.older_text_status.startsWith('NOT VERIFIED'));
});

test('C 四種法律解釋：每條測試條文皆輸出文義／體系／歷史／目的，八欄齊備且原文逐字', () => {
  for (const no of TEST_ARTICLES) {
    const it = interpretArticle(lawSet, no);
    assert.deepEqual(it.methods.map((m) => m.method), ['文義解釋', '體系解釋', '歷史解釋', '目的解釋']);
    for (const m of it.methods) {
      for (const f of ['object', 'article_text', 'method', 'reasoning', 'legal_basis', 'alternatives', 'limits', 'to_confirm']) assert.ok(m[f] != null && (!Array.isArray(m[f]) || m[f].length), no + ' ' + m.method + ' 缺 ' + f);
      assert.equal(m.article_text, findArticle(law, no).text);
      assert.ok(!m.reasoning.includes(m.article_text), '推理不得冒充原文');
      assert.match(m.generated_by, /非法條原文/);
    }
  }
  const sys16 = interpretArticle(lawSet, '16').methods[1];
  assert.deepEqual(sys16.explicit_references[0].targets, ['14', '15']);
  assert.ok(sys16.enforcement_rule_references.length > 0, '施行細則援引第十六條');
  assert.equal(interpretArticle(lawSet, '1').methods[3].purpose_clause_found, false);
});

test('D 法律三段論：大前提＝官方原文與要件、小前提＝事實證據、結論非審計決定', () => {
  for (const no of TEST_ARTICLES) {
    const s = subsume(lawSet, no, articleTestFacts(no).verified);
    assert.equal(s.major_premise.norm_text, findArticle(law, no).text);
    assert.ok(s.minor_premise.facts.length > 0);
    assert.equal(s.conclusion.outcome, 'elements_supported');
    assert.equal(s.conclusion.is_audit_decision, false);
    assert.equal(s.conclusion.is_illegality_finding, false);
  }
});

test('E 構成要件涵攝：逐項比對；要件片段為原文子字串；僅資料異常不得認定要件成立', () => {
  for (const [no, els] of Object.entries(ELEMENT_MAPS)) for (const e of els) assert.ok(findArticle(law, no).text.includes(e.span), no + ':' + e.span);
  for (const no of TEST_ARTICLES) {
    const s = subsume(lawSet, no, articleTestFacts(no).anomaly);
    assert.equal(s.element_matching.length, ELEMENT_MAPS[no].length);
    assert.notEqual(s.conclusion.outcome, 'elements_supported');
    assert.equal(s.element_matching[0].status, 'unproven');
  }
  const neg = subsume(lawSet, '40', [{ id: 'N1', statement: '查證後並無計算錯誤或違法情事', evidence: [{ id: 'NE', kind: 'document', verified_by_human: true, source: '測試' }], bears_on: { 'a40-cond': 'contradicts' } }]);
  assert.equal(neg.conclusion.outcome, 'elements_not_met');
  assert.deepEqual(neg.unmet_elements, ['發現計算錯誤或違法情事']);
});

test('F 反方論證與第10條 AI 特別測試：不預設違法、區分三層、AI 錯誤不等於個人責任', () => {
  const [s1, s2] = ARTICLE10_SCENARIOS.map((s) => analyzeAuditLiability(lawSet, s));
  assert.equal(s1.article10_subsumption.conclusion.outcome, 'elements_supported');
  assert.notEqual(s2.article10_subsumption.conclusion.outcome, 'elements_supported');
  assert.ok(s2.article10_subsumption.counter_arguments.length > 0);
  assert.ok(s2.article10_subsumption.unfavourable_evidence.length > 0);
  for (const a of [s1, s2]) { assert.equal(a.presumes_ai_illegal, false); assert.equal(a.equates_ai_error_with_personal_liability, false); assert.equal(a.is_audit_decision, false); assert.equal(a.sections.length, 9); }
  assert.equal(s1.tiers.auditor_verified_facts.length, 1);
  assert.equal(s2.tiers.legal_audit_judgments.length, 0, 'AI 自行寫的違失結論不得列為審計判斷');
  assert.equal(s2.tiers.ai_risk_clues.length, 1);
  assert.ok(!JSON.stringify(s2).includes('違法認定成立'));
});

test('G 法律來源追溯：每個 legal_basis 來源編號可回溯且雜湊相符；竄改後失敗', async () => {
  for (const no of ['10', '16', '41']) for (const m of interpretArticle(lawSet, no).methods) for (const ref of m.legal_basis.filter((r) => /#/.test(r))) {
    const t = await traceSource(lawSet, ref);
    assert.ok(t.ok, ref + ' ' + t.reason);
  }
  const bad = sourceRef(law, '10').ref.replace(/@.*/, '@000000000000');
  assert.equal((await traceSource(lawSet, bad)).ok, false);
});

test('H 證據不足：無事實時全部未證明並列人工判斷事項；第22章與學說標 NOT VERIFIED', () => {
  const s = subsume(lawSet, '10', []);
  assert.equal(s.conclusion.outcome, 'undetermined');
  assert.equal(s.unproven_facts.length, 4);
  assert.ok(s.human_review_items.length >= 4);
  const la = buildLegalAnalysis(lawSet, {});
  assert.equal(la.judgments.status, 'NOT VERIFIED');
  assert.equal(la.judgments.items.length, 0);
  assert.equal(la.doctrine.status, 'NOT VERIFIED');
});

test('I 報告匯出：第1–17章不變且第18–25章依序接續；HeadlessChrome 列印 PDF 可抽出各章文字', async () => {
  const la = buildLegalAnalysis(lawSet, { integrity_findings: [{ subject_key: '測試科目', explanation: '決算＋修正≠審定（測試）' }] });
  const base = { sha256: 'abc123', engine: {}, generated_at: '2026-12-12T00:00:00Z' };
  const without = buildReportHtml(base);
  const html = buildReportHtml({ ...base, legal_analysis: la });
  const heads = ['一、封面', '十七、限制與免責聲明', ...LEGAL_CHAPTERS.map(([n, t]) => n + '、' + t)];
  let pos = -1;
  for (const h of heads) { const i = html.indexOf(h); assert.ok(i > pos, h + ' 順序'); pos = i; }
  assert.ok(html.startsWith(without.replace('\n\n</body>\n</html>\n', '').slice(0, 2000)));
  assert.ok(!without.includes('十八、異常事實'), '無法律分析時不得多出空白章節');
  const chrome = ['/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));
  if (!chrome) return test.skip('NOT VERIFIED：無 Chrome');
  const dir = mkdtempSync(join(tmpdir(), 'th-legal-'));
  writeFileSync(join(dir, 'r.html'), html);
  execFileSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--no-pdf-header-footer', '--print-to-pdf=' + join(dir, 'r.pdf'), 'file://' + join(dir, 'r.html')], { stdio: 'ignore', timeout: 120000 });
  const txt = execFileSync('pdftotext', ['-layout', join(dir, 'r.pdf'), '-'], { encoding: 'utf8' }).replace(/\s+/g, '');
  for (const [n, t] of LEGAL_CHAPTERS) assert.ok(txt.includes((n + '、' + t).replace(/\s+/g, '')), 'PDF 缺 ' + n);
  assert.ok(txt.includes('審計人員依法獨立行使其審計職權，不受干涉。'));
  const pages = Number(/Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [join(dir, 'r.pdf')], { encoding: 'utf8' }))[1]);
  assert.ok(pages > 10);
  console.log('PDF pages=' + pages + ' file=' + join(dir, 'r.pdf'));
});

test('九項驗收：每項由實際函式檢查並回傳 PASS／FAIL', async () => {
  const r = await runAcceptanceChecks(lawSet, (la) => buildReportHtml({ legal_analysis: la, engine: {}, sha256: 'x' }));
  assert.equal(r.length, 9);
  for (const x of r) { assert.ok(x.function); assert.ok(x.detail); assert.equal(x.pass, true, x.id + ' ' + x.detail); }
});
