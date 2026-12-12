import { detectCompany, interpret, RULES, LABEL, fmt } from '../src/company-tax-anomaly.mjs';
import { fetchCompanyRepo, fetchCompanyBackend } from '../src/company-tax-client.mjs';
import { MANIFEST } from '../src/company-tax-manifest.mjs';
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const S = { repo: null, backend: null, flags: null, ev: new Map(), f: { co: '', ind: '', per: '', rule: '' } };
const pct = (v) => (v === null || v === undefined ? '－' : (v >= 0 ? '+' : '') + v.toFixed(1) + '%');
function card(f) {
  const it = f.interpretation || S.ev.get(f.id) || interpret(f, null);
  const ev = f.evidence || {}; const d = it.decomposition;
  const fromBackend = S.backend && S.backend.status === 'CONFIRMED' && S.backend.top.some((t) => t.id === f.id);
  return '<li style="margin:.5em 0"><b>' + f.roc + ' 年 Q' + f.q + '｜' + esc(f.name) + '（' + esc(f.code) + '，' + esc(f.market) + '・' + esc(f.industry) + '）｜' + esc(f.account) + ' ' + fmt(f.amount) + ' 千元</b>［' + f.severity + '］<br>' +
    '基準 ' + fmt(f.baseline) + '｜差額 ' + fmt(f.difference) + '｜' + pct(f.pct) + (f.etr !== undefined ? '｜有效稅率 ' + (f.etr * 100).toFixed(1) + '% vs ' + (f.etr_baseline * 100).toFixed(1) + '%' : '') + '<br>規則：' + esc(f.rule) + ' — ' + esc(f.rule_text) +
    '<br><b>判定：' + esc(it.verdict) + '</b>' + (it.quote_verdict && it.quote_verdict !== it.verdict ? '（附註引文判定：' + esc(it.quote_verdict) + '）' : '') + '｜資料來源：' + (fromBackend ? '後端 tax_audit_datasets（TOP100）' : 'repo 快照') +
    '<br><b>原因：</b>' + esc(f.cause || it.missing || '尚未查明') +
    '<br><b>佐證資料：</b>' + (ev.pdf_url ? '<a href="' + esc(ev.pdf_url) + '" target="_blank" rel="noopener">財報 PDF</a>' + (ev.pdf_page ? ' 第 ' + ev.pdf_page + ' 頁' : '') + (ev.quote ? '｜原文「' + esc(ev.quote) + '」' : '') + '｜SHA-256 ' + esc((ev.pdf_sha256 || '').slice(0, 12)) + '…' : '無可用 PDF 證據') + '｜<a href="' + esc(f.source.url) + '" target="_blank" rel="noopener">MOPS 財報</a>｜' + esc(f.source.zip) + ' → ' + esc(f.source.file) + (f.source.element ? '｜' + esc(f.source.element) : '') +
    (d && d.applicable ? '<br>數字分解（由財報數字計算）：稅額變動 ' + fmt(d.delta_tax) + '＝稅前淨利效應 ' + fmt(d.pbt_effect) + '＋稅率效應 ' + fmt(d.rate_effect) : '') +
    '<br><b>結果分析：</b>' + esc(f.analysis || '') + (it.missing ? '<br>缺：' + esc(it.missing) + '（已列入後端重試佇列 MOPS-COMPANY-TAX-RETRY-QUEUE）' : '') + '</li>';
}
function list() {
  const { co, ind, per, rule } = S.f;
  return S.flags.filter((f) => (!co || f.code.includes(co) || f.name.includes(co)) && (!ind || f.industry === ind) && (!per || per === f.roc + 'Q' + f.q) && (!rule || f.rule === rule));
}
async function render(root) {
  const head = '<h3>公司層級稅務異常（上市櫃公司公開財報，' + esc(LABEL) + '）</h3><p style="font-size:.9em">資料：公開資訊觀測站 XBRL 財報全檔；個別納稅人申報資料依稅捐稽徵法第 33 條保密，不使用。金額單位千元。</p>';
  if (!S.repo) { root.innerHTML = head + '<p>讀取中…</p>'; S.backend = await fetchCompanyBackend().catch((e) => ({ status: 'BLOCKED', reason: String(e.message || e), top: [] })); S.repo = await fetchCompanyRepo(); }
  if (S.repo.status !== 'CONFIRMED') { root.innerHTML = head + '<p id="thct-status" data-status="BLOCKED">BLOCKED：' + esc(S.repo.reason) + '</p>'; return; }
  const top = S.backend.status === 'CONFIRMED' && S.backend.top.length ? S.backend.top : S.repo.top;
  S.ev = new Map(top.map((t) => [t.id, t.interpretation]));
  if (!S.flags) S.flags = top;
  const inds = [...new Set(S.repo.rows.map((r) => r.industry))].sort();
  const pers = [...new Set(S.repo.rows.map((r) => (r.y - 1911) + 'Q' + r.q))].sort();
  const L = list();
  root.innerHTML = head + '<p id="thct-status" data-status="' + esc(S.backend.status) + '">後端：' + esc(S.backend.status) + (S.backend.count ? '（' + S.backend.count + ' 筆公司季資料）' : '（' + esc(S.backend.reason) + '）') + '｜快照：' + esc(S.repo.source) + '，' + S.repo.rows.length + ' 筆</p>' +
    '<div><input id="thct-co" placeholder="公司代號或名稱" value="' + esc(S.f.co) + '" style="width:9em"> <select id="thct-ind"><option value="">全部產業</option>' + inds.map((i) => '<option' + (i === S.f.ind ? ' selected' : '') + '>' + esc(i) + '</option>').join('') + '</select> <select id="thct-per"><option value="">全部季別</option>' + pers.map((p) => '<option' + (p === S.f.per ? ' selected' : '') + '>' + p + '</option>').join('') + '</select> <select id="thct-rule"><option value="">全部規則</option>' + Object.keys(RULES).map((k) => '<option' + (k === S.f.rule ? ' selected' : '') + '>' + k + '</option>').join('') + '</select> <button type="button" id="thct-run">執行天衡公司層級分析</button></div>' +
    '<p id="thct-count">' + (S.flags === top ? '目前顯示前 100 名（含附註佐證）；按「執行」重算全部旗標。' : '全部旗標 ' + S.flags.length + ' 筆（引擎重算，預期 ' + MANIFEST.flags_total + '）') + '｜符合篩選 ' + L.length + ' 筆</p><ol id="thct-list">' + L.slice(0, 50).map(card).join('') + '</ol>';
  const re = () => render(root);
  root.querySelector('#thct-co').onchange = (e) => { S.f.co = e.target.value.trim(); re(); };
  root.querySelector('#thct-ind').onchange = (e) => { S.f.ind = e.target.value; re(); };
  root.querySelector('#thct-per').onchange = (e) => { S.f.per = e.target.value; re(); };
  root.querySelector('#thct-rule').onchange = (e) => { S.f.rule = e.target.value; re(); };
  root.querySelector('#thct-run').onclick = () => { const byId = new Map(top.map((t) => [t.id, t])); S.flags = detectCompany(S.repo.rows).map((f) => byId.get(f.id) || f); re(); };
}
export function mount(root = typeof document !== 'undefined' ? document.getElementById('thct-panel') : null) { if (root) render(root).catch((e) => { root.textContent = 'BLOCKED：' + (e.message || e); }); }
if (typeof document !== 'undefined') mount();
