import { loadSupabaseConfig, fetchFiscalYears, fetchDatasetsForYears, fetchRowsForYears, fetchOfficialFindings, restGetAll } from "../../tianheng-blind-sim/src/db-client.mjs";

const $ = (id) => document.getElementById(id);
const state = { cfg:null, years:[], datasets:[], rows:[], findings:[], selectedGroup:"01" };
const fmt = (v) => new Intl.NumberFormat("zh-TW").format(Number(v)||0);
const safe = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

function setStatus(message, kind="info") {
  const el=$("dbStatus"); if(!el)return;
  el.textContent=message; el.dataset.kind=kind;
}
function selectedYears() {
  return Array.from($("auditYears").selectedOptions).map(o=>o.value);
}
function groupDatasets() {
  const g=state.selectedGroup;
  const words={
    "01":["教育","學校","研究","國科會","人才","教育部"],
    "02":["國防","外交","軍事","國安"],
    "03":["交通","工程","住宅","水利","公共建設"],
    "04":["經濟","產業","科技","農業","補助"],
    "05":["環境","能源","氣候","永續"],
    "06":["地方","縣市","直轄市","補助"],
    "07":["債務","公債","利息","償債"],
    "08":["健保","保險","醫療","長照","社會保障","基金"]
  }[g] || [];
  return state.datasets.filter(d => words.some(w => ((d.name||"")+" "+(d.agency||"")+" "+(d.category||"")).includes(w)));
}
function renderData() {
  const ds=groupDatasets();
  $("datasetCount").textContent=fmt(ds.length);
  $("rowCount").textContent=fmt(state.rows.length);
  $("officialFindingCount").textContent=fmt(state.findings.length);
  const list=$("datasetList"); list.innerHTML="";
  if(!ds.length) {
    list.innerHTML='<p class="audit-footnote">所選年度及資料組目前沒有符合分類的資料集紀錄。這不代表官方沒有資料；請查看下方官方來源入口。</p>';
  } else {
    const table=document.createElement("table");
    table.className="audit-db-table";
    table.innerHTML="<thead><tr><th>資料集</th><th>機關</th><th>年度</th><th>解析狀態</th><th>來源</th></tr></thead><tbody></tbody>";
    const body=table.querySelector("tbody");
    ds.forEach(d=>{
      const tr=document.createElement("tr");
      const source=d.official_page||d.official_url||"";
      tr.innerHTML="<td>"+safe(d.name)+"</td><td>"+safe(d.agency)+"</td><td>"+safe(d.fiscal_year||"未標示")+"</td><td>"+safe(d.parse_status||"UNKNOWN")+"</td><td>"+(source?'<a target="_blank" rel="noopener" href="'+safe(source)+'">官方來源</a>':"未提供")+"</td>";
      body.appendChild(tr);
    });
    list.appendChild(table);
  }
  const f=$("officialFindings"); f.innerHTML="";
  const relevant=state.findings.filter(x=>!x.fiscal_year||selectedYears().includes(String(x.fiscal_year)));
  if(!relevant.length) f.innerHTML='<p class="audit-footnote">目前所選年度沒有可顯示的審計部公開查核事項。</p>';
  else relevant.slice(0,30).forEach(x=>{
    const article=document.createElement("article");article.className="audit-finding";
    article.innerHTML="<strong>"+safe(x.title||x.subject_key||"公開查核事項")+"</strong><p>"+safe(x.finding_text||"")+"</p><small>"+safe(x.fiscal_year||"年度未標示")+"｜"+safe(x.agency||"機關未標示")+"｜"+safe(x.page||"")+"</small>";
    f.appendChild(article);
  });
  $("aiRunCount").textContent="0";
  $("aiResultState").textContent="尚無 AI 審計執行紀錄";
}
async function refreshYears() {
  setStatus("正在連接 Supabase…");
  state.cfg=await loadSupabaseConfig(fetch,"./dawn-light-runtime.js");
  state.years=await fetchFiscalYears(state.cfg);
  const select=$("auditYears");select.innerHTML="";
  state.years.forEach(y=>{const o=document.createElement("option");o.value=y;o.textContent=y+" 年度";o.selected=true;select.appendChild(o);});
  setStatus("Supabase 已連線｜年度清單 "+state.years.length+" 筆","ok");
}
async function refreshGroup() {
  if(!state.cfg) return;
  setStatus("正在讀取所選年度的資料集與解析資料…");
  const years=selectedYears();
  const [datasets,rows,findings]=await Promise.all([
    fetchDatasetsForYears(state.cfg,years),
    fetchRowsForYears(state.cfg,years),
    fetchOfficialFindings(state.cfg)
  ]);
  state.datasets=datasets;state.rows=rows;state.findings=findings;
  renderData();
  setStatus("資料庫讀取完成｜資料集 "+fmt(datasets.length)+"｜解析資料列 "+fmt(rows.length)+"｜公開查核事項 "+fmt(findings.length),"ok");
}
function bind() {
  $("auditYears").addEventListener("change",()=>refreshGroup().catch(e=>setStatus(e.message,"error")));
  $("reloadAuditDb").addEventListener("click",()=>refreshGroup().catch(e=>setStatus(e.message,"error")));
  $("downloadOfficial").addEventListener("click",()=>window.open("https://data.gov.tw/","_blank","noopener"));
  $("auditGroups").addEventListener("click",e=>{
    const b=e.target.closest("[data-group]");if(!b)return;
    state.selectedGroup=b.dataset.group;
    $("auditGroups").querySelectorAll("[data-group]").forEach(x=>x.classList.toggle("selected",x===b));
    renderData();
  });
}
export async function initNationalAuditWorkbench() {
  bind();
  try { await refreshYears(); await refreshGroup(); }
  catch(e) {
    setStatus("資料庫連線受阻："+(e.message||"未知錯誤"),"error");
    $("datasetList").innerHTML='<p class="audit-footnote">目前無法讀取資料庫。請確認網路、公開讀取權限及既有連線設定。</p>';
  }
}
