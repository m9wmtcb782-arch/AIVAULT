/* 天衡第二階段｜法律推理引擎操作區（附加於 #siafic-dash，不更動既有區塊）。
 * 所有顯示內容皆由引擎即時計算；九項自動檢查結果與人工勾選清單分開，勾選不會改變自動結果。 */
const BASE = '../src/';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ST = { met: '符合', not_met: '不符合', unproven: '未證明', disputed: '有爭議' };

async function mount() {
  const host = document.getElementById('siafic-dash');
  if (!host || document.getElementById('th-legal-engine')) return;
  const style = document.createElement('style');
  style.textContent = '#th-legal-engine{margin:14px 0 20px;padding:14px;background:#0b1c2e;border:1px solid #236080;border-radius:10px;color:#d5e8f7;font-size:13px;line-height:1.55}' +
    '#th-legal-engine h2{font-size:15px;color:#7ee7ff;margin:0 0 6px}#th-legal-engine h3{font-size:14px;color:#9be7c4;margin:12px 0 6px}' +
    '#th-legal-engine .thle-note{font-size:12px;color:#9fbcd0}#th-legal-engine .thle-card{border-top:1px solid #16344f;padding:8px 2px;overflow-wrap:anywhere}' +
    '#th-legal-engine .thle-law{background:#071423;border-left:3px solid #2dd4bf;padding:6px 8px;white-space:pre-wrap}#th-legal-engine .thle-gen{border-left:3px solid #c9a227;padding:4px 8px;color:#e8d9a8}' +
    '#th-legal-engine .ok{color:#34d399;font-weight:700}#th-legal-engine .ng{color:#f87171;font-weight:700}#th-legal-engine .nv{color:#fbbf24;font-weight:700}' +
    '#th-legal-engine select,#th-legal-engine button{background:#0d2840;border:1px solid #2a6a9a;color:#d5e8f7;padding:7px 10px;border-radius:6px;font-size:14px;margin:4px 6px 4px 0}' +
    '#th-legal-engine iframe{width:100%;height:70vh;border:1px solid #0d4f6b;background:#fff}.thla-auto{display:block;font-size:11px;margin-top:2px}';
  document.head.appendChild(style);
  const sec = document.createElement('section');
  sec.id = 'th-legal-engine';
  sec.innerHTML = '<h2>天衡第二階段｜法律解釋・演繹・涵攝・審計責任引擎</h2>' +
    '<p class="thle-note">確定性規則引擎，條文逐字取自全國法規資料庫（抓取時間與 SHA-256 見下）。綠框＝官方原文；黃框＝引擎推論（非法條原文、非學說、非正式審計決定）。未取得官方來源者標示 NOT VERIFIED。</p>' +
    '<div><select id="thle-art" aria-label="選擇條文"></select><button type="button" id="thle-run">執行法律分析</button><button type="button" id="thle-a10">第10條 AI 使用特別測試</button><button type="button" id="thle-report">預覽第18–25章報告</button></div>' +
    '<div id="thle-status" class="thle-note">載入法規資料集中…</div><div id="thle-out"></div>' +
    '<h3>九項驗收需求｜自動檢查（實際執行引擎）</h3><div id="thle-accept" class="thle-note">執行中…</div><div id="thle-report-wrap"></div>';
  const anchor = document.getElementById('th-legal-acceptance');
  if (anchor && anchor.parentNode === host) anchor.insertAdjacentElement('afterend', sec); else host.appendChild(sec);
  const [src, interp, subm, liab, rep, acc, els, pdf] = await Promise.all(['legal-source.mjs', 'legal-interpretation.mjs', 'legal-subsumption.mjs', 'audit-liability.mjs', 'legal-report.mjs', 'legal-acceptance.mjs', 'legal-elements.mjs', 'pdf-report.mjs'].map((f) => import(new URL(BASE + f, import.meta.url).href)));
  let lawSet;
  try { lawSet = await src.loadLawSet(); } catch (e) { document.getElementById('thle-status').innerHTML = '<span class="ng">法規資料集載入失敗：' + esc(e.message) + '</span>'; return; }
  const law = lawSet.primary;
  document.getElementById('thle-status').innerHTML = '已載入：' + Object.values(lawSet.lawsById).map((l) => esc(l.name) + '（' + l.articles.length + ' 條，抓取 ' + esc(l.source.law_all_fetched_at) + '）').join('；');
  const sel = document.getElementById('thle-art');
  sel.innerHTML = els.TEST_ARTICLES.map((n) => '<option value="' + n + '"' + (n === '10' ? ' selected' : '') + '>審計法第 ' + n + ' 條</option>').join('');
  const out = document.getElementById('thle-out');

  function renderArticle(no) {
    const r = src.articleRecord(lawSet, 'audit-act', no);
    const it = interp.interpretArticle(lawSet, no);
    const f = rep.articleTestFacts(no);
    const cases = [['A 書證查證支持（測試情境）', f.verified], ['B 僅資料異常（測試情境）', f.anomaly], ['C 無事實', []]].map(([t, facts]) => [t, subm.subsume(lawSet, no, facts)]);
    let h = '<div class="thle-card"><b>' + esc(r.law_name + r.article_no) + '</b>｜來源 <a href="' + esc(r.official_url) + '" target="_blank" rel="noopener">' + esc(r.official_url) + '</a>｜SHA-256 ' + esc(String(r.sha256).slice(0, 16)) + '…' +
      '<div class="thle-law">' + esc(r.text) + '</div>' +
      '公布 ' + esc(r.promulgation_date.iso) + '｜最近修正 ' + esc(r.latest_amendment_date.iso) + '｜生效 ' + esc(r.effective_date.value || '') + ' <span class="nv">' + esc(r.effective_date.status) + '</span>｜適用期間 ' + esc(r.applicable_period.from || 'NOT VERIFIED') + ' 起（' + esc(r.applicable_period.status) + '）' +
      '<div>' + r.warnings.map((w) => '⚠ ' + esc(w.text)).join('<br>') + '</div></div>';
    for (const m of it.methods || []) h += '<div class="thle-card"><b>' + esc(m.method) + '</b><div class="thle-gen">' + m.reasoning.map(esc).join('<br>') + '</div>法律依據：' + esc(m.legal_basis.join('、')) + '<br>不同解釋：' + esc(m.alternatives.join(' ')) + '<br>限制：' + esc(m.limits.join(' ')) + '<br>待確認：<span class="nv">' + esc(m.to_confirm.join(' ')) + '</span></div>';
    for (const [t, s] of cases) h += '<div class="thle-card"><b>三段論｜' + esc(t) + '</b>：' + esc(s.conclusion.text) + '<br>' + s.element_matching.map((e) => esc(e.label) + '＝' + (ST[e.status] || e.status) + '（' + esc(e.why) + '）').join('<br>') + '<br>反方論證：' + esc(s.counter_arguments.join(' ')) + '</div>';
    out.innerHTML = h;
  }
  function renderA10() {
    let h = '';
    for (const sc of liab.ARTICLE10_SCENARIOS) {
      const a = liab.analyzeAuditLiability(lawSet, sc);
      h += '<div class="thle-card"><b>' + esc(sc.title) + '</b>：' + esc(a.ai_role_assessment) + '<br>第10條涵攝：' + esc(a.article10_subsumption.conclusion.text) + '<br>' + a.sections.map((s) => '<b>' + esc(s.title) + '</b>：<span class="thle-gen" style="display:block">' + esc(s.findings.join(' ')) + '</span>').join('') +
        'AI 風險線索 ' + a.tiers.ai_risk_clues.length + '｜查證後事實 ' + a.tiers.auditor_verified_facts.length + '｜依法作成之審計判斷 ' + a.tiers.legal_audit_judgments.length + '<br><span class="nv">' + esc(a.disclaimer) + '</span></div>';
    }
    out.innerHTML = h;
  }
  document.getElementById('thle-run').addEventListener('click', () => renderArticle(sel.value));
  document.getElementById('thle-a10').addEventListener('click', renderA10);
  document.getElementById('thle-report').addEventListener('click', () => {
    const la = rep.buildLegalAnalysis(lawSet, (window.__thbsLastReport || {}));
    const wrap = document.getElementById('thle-report-wrap');
    wrap.innerHTML = '<p class="thle-note">淺色報告預覽（第18–25章）。在預覽內按「列印／儲存為 PDF」。執行模擬後匯出的完整報告亦會自動接在第17章之後。</p>';
    const fr = document.createElement('iframe'); fr.id = 'thle-report-frame'; fr.title = '天衡法律分析報告預覽';
    wrap.appendChild(fr); fr.srcdoc = rep.buildLegalReportHtml(la, pdf.reportCss());
  });
  renderArticle('10');
  const results = await acc.runAcceptanceChecks(lawSet, (la) => pdf.buildReportHtml({ legal_analysis: la, engine: {}, sha256: 'acceptance-check' }));
  window.__thleAcceptance = results;
  document.getElementById('thle-accept').innerHTML = results.map((x, i) => '<div class="thle-card">' + (i + 1) + '. ' + esc(x.label) + '　<span class="' + (x.pass ? 'ok">自動檢查 PASS' : 'ng">自動檢查 FAIL') + '</span><br>函式：' + esc(x.function) + '<br>結果：' + esc(x.detail) + '</div>').join('') +
    '<p class="thle-note">此為本頁即時重跑引擎的自動檢查，與上方人工勾選清單分開；正式驗收由 ChatGPT 獨立執行，不以此自行宣稱全部通過。node 測試紀錄：modules/tianheng-blind-sim/tests/phase2-test-log.md</p>';
  for (const x of results) {
    const box = document.querySelector('#th-legal-acceptance input[data-check="' + x.id + '"]');
    if (box && box.parentNode && !box.parentNode.querySelector('.thla-auto')) {
      const b = document.createElement('span'); b.className = 'thla-auto ' + (x.pass ? 'ok' : 'ng');
      b.style.color = x.pass ? '#34d399' : '#f87171';
      b.textContent = '自動檢查：' + (x.pass ? 'PASS' : 'FAIL') + '（人工勾選不影響此結果）';
      box.parentNode.querySelector('span').appendChild(b);
    }
  }
}
const start = () => setTimeout(() => mount().catch((e) => { const s = document.getElementById('thle-status'); if (s) s.textContent = '法律引擎載入失敗：' + e.message; }), 0);
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true }); else start();

// 新增全球經濟審計面板：獨立載入，失敗不影響既有法律推理面板。
import('./global-economic-engines-panel.mjs').catch((e) => console.error('[Tianheng] global economic engines panel failed to load:', e));
