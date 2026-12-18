/* 天衡全球經濟審計 12 引擎面板；只讀輸入，不寫入資料庫。 */
const SRC = '../src/global-economic-engines.mjs';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const STATUS = { CONFIRMED:'已驗證來源並完成計算', 'NOT VERIFIED':'來源未驗證／結果不可作正式結論', REQUIRES_TEST:'缺少必要資料', BLOCKED:'停止執行' };
const COLORS = { CONFIRMED:'#34d399', 'NOT VERIFIED':'#fbbf24', REQUIRES_TEST:'#fbbf24', BLOCKED:'#f87171' };

async function mountGlobalEconomicEngines() {
  const host = document.getElementById('siafic-dash');
  if (!host || document.getElementById('th-global-economic-engines')) return;
  const mod = await import(new URL(SRC, import.meta.url).href);
  const style = document.createElement('style');
  style.textContent = [
    '#th-global-economic-engines{margin:14px 0 24px;padding:14px;background:#0b1c2e;border:1px solid #236080;border-radius:10px;color:#d5e8f7;font-size:13px;line-height:1.55}',
    '#th-global-economic-engines h2{font-size:16px;color:#7ee7ff;margin:0 0 6px}',
    '#th-global-economic-engines .thge-note{font-size:12px;color:#9fbcd0;margin:6px 0 10px}',
    '#th-global-economic-engines .thge-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}',
    '#th-global-economic-engines .thge-card{background:#071422;border:1px solid #16344f;border-radius:8px;padding:10px;min-width:0;overflow-wrap:anywhere}',
    '#th-global-economic-engines .thge-card h3{font-size:13px;color:#e8f6ff;margin:0 0 5px}',
    '#th-global-economic-engines .thge-status{font-size:11px;font-weight:700}',
    '#th-global-economic-engines textarea{width:100%;min-height:130px;background:#06101c;border:1px solid #1a3a5c;color:#d5e8f7;border-radius:8px;padding:9px;font:12px/1.5 ui-monospace,monospace}',
    '#th-global-economic-engines button{background:#0d2840;border:1px solid #2a6a9a;color:#d5e8f7;padding:8px 12px;border-radius:6px;font-size:13px;margin:5px 6px 5px 0}',
    '#th-global-economic-engines pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#06101c;padding:8px;border-radius:6px;font-size:11px;color:#b9d2e5}',
    '@media(max-width:768px){#th-global-economic-engines .thge-grid{grid-template-columns:1fr}}'
  ].join('');
  document.head.appendChild(style);
  const sec = document.createElement('section');
  sec.id = 'th-global-economic-engines';
  sec.innerHTML = '<h2>天衡｜全球經濟與財政審計・12 個推理引擎</h2>' +
    '<p class="thge-note">新增獨立於原財稅 12 引擎及第 13 偵測器的全球經濟分析層。此版本提供可執行計算核心；官方資料 API 尚未接通時，系統不會產生虛構數值。來源只有在資料介接器標記 CONFIRMED 且提供官方 URL 時，才會顯示已驗證。</p>' +
    '<div id="thge-count" class="thge-note">引擎載入中…</div>' +
    '<div id="thge-grid" class="thge-grid"></div>' +
    '<h3 style="color:#7ee7ff;margin:14px 0 6px;font-size:13px">資料輸入／介接測試</h3>' +
    '<p class="thge-note">可貼入標準化 JSON（observations、documents、policyObservations、tradeFlows、riskEdges、scenario）。正式環境應由官方 API 介接器提供，不應手動輸入未驗證數據。</p>' +
    '<textarea id="thge-json" spellcheck="false" aria-label="標準化經濟資料 JSON" placeholder=\'{"observations":[],"documents":[],"policyObservations":[],"tradeFlows":[],"riskEdges":[],"scenario":{"baseline":{},"shocks":{}}}\'></textarea>' +
    '<div><button type="button" id="thge-run">執行 12 個引擎</button><button type="button" id="thge-use-connected">讀取已連接資料</button></div>' +
    '<div id="thge-detail" class="thge-note" role="status">目前尚未執行。沒有資料時，各引擎會明確顯示缺資料，不會產生假結果。</div>';
  host.appendChild(sec);

  const grid = sec.querySelector('#thge-grid');
  const detail = sec.querySelector('#thge-detail');
  const count = sec.querySelector('#thge-count');
  const json = sec.querySelector('#thge-json');
  function render(data) {
    const run = mod.runGlobalEconomicEngines(data || {});
    const confirmed = run.results.filter(x=>x.status==='CONFIRMED').length;
    count.textContent = '版本 ' + run.version + '｜12 個引擎已載入｜本次來源已驗證並計算：' + confirmed + '／12｜執行時間：' + run.executed_at;
    grid.innerHTML = run.results.map((r,i)=>{
      const def = mod.GLOBAL_ECONOMIC_ENGINES[i];
      return '<article class="thge-card"><h3>' + esc(def.id) + '｜' + esc(def.name) + '</h3>' +
        '<div class="thge-status" style="color:' + (COLORS[r.status]||'#fbbf24') + '">' + esc(STATUS[r.status]||r.status) + '</div>' +
        '<p>' + esc(r.summary) + '</p>' +
        '<p class="thge-note">部門：' + esc(def.department) + '</p>' +
        '<p class="thge-note">方法：' + esc(def.purpose) + '</p>' +
        (Object.keys(r.metrics||{}).length ? '<pre>' + esc(JSON.stringify(r.metrics,null,2)) + '</pre>' : '') +
        (r.caveats||[]).map(c=>'<p class="thge-note">限制：' + esc(c) + '</p>').join('') +
        '</article>';
    }).join('');
    detail.textContent = '本次執行完成。結果只反映輸入資料與指定計算方法；不得將未驗證資料或線索視為正式審計結論。';
    window.__TH_GLOBAL_ECONOMIC_LAST_RUN = run;
    return run;
  }
  sec.querySelector('#thge-run').addEventListener('click',()=>{
    try { const parsed=JSON.parse(json.value || '{}'); render(parsed); }
    catch(e){ detail.textContent='JSON 格式錯誤：'+e.message; }
  });
  sec.querySelector('#thge-use-connected').addEventListener('click',()=>{
    const connected=window.__TH_GLOBAL_ECONOMIC_DATA;
    if(!connected){ detail.textContent='NOT VERIFIED：目前頁面沒有已連接的全球經濟資料介接器。尚未呼叫外部 API，也沒有建立資料。'; return; }
    json.value=JSON.stringify(connected,null,2);
    render(connected);
  });
  const connected=window.__TH_GLOBAL_ECONOMIC_DATA;
  if(connected){json.value=JSON.stringify(connected,null,2);render(connected);}
  else render({});
}
const start = () => setTimeout(() => mountGlobalEconomicEngines().catch(e=>{
  const host=document.getElementById('siafic-dash');
  if(host&&!document.getElementById('th-global-economic-engines-error')){
    const p=document.createElement('p');p.id='th-global-economic-engines-error';p.textContent='全球經濟引擎面板載入失敗：'+e.message;host.appendChild(p);
  }
}),0);
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
