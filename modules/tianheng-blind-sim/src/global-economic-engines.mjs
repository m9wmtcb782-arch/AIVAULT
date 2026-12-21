/**
 * 天衡｜全球經濟與財政審計 12 推理引擎
 * Pure calculation layer. No fabricated fixtures, no network calls, no database writes.
 * Input contract:
 * { observations:[{country,indicator,period,value,unit,frequency,sector,entity,
 *   source:{name,url,status:"CONFIRMED"}}],
 *   documents:[{country,period,sentiment_score,source:{...}}],
 *   policyObservations:[{group:"treatment"|"control",period,phase:"pre"|"post",outcome}],
 *   tradeFlows:[{reporter,partner,period,export_value,import_value,source:{...}}],
 *   riskEdges:[{from,to,weight,source:{...}}],
 *   scenario:{baseline:{key:number},shocks:{key:number}} }
 *
 * CONFIRMED means the supplied adapter has independently verified the source record.
 * The engines never upgrade an unverified input to CONFIRMED.
 */
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const arr = (v) => Array.isArray(v) ? v : [];
const sortPeriod = (a, b) => String(a.period).localeCompare(String(b.period));
const sourceVerified = (r) => r && r.source && r.source.status === 'CONFIRMED' && typeof r.source.url === 'string' && /^https?:\/\//i.test(r.source.url);
const result = (id, status, summary, metrics = {}, caveats = [], evidence = []) => ({
  engine_id: id, status, summary, metrics, caveats, evidence
});
const recordsFor = (data, country, indicator) => arr(data.observations)
  .filter((r) => (!country || r.country === country) && (!indicator || r.indicator === indicator) && finite(r.value))
  .sort(sortPeriod);
const provenance = (rows) => rows.length > 0 && rows.every(sourceVerified) ? 'CONFIRMED' : 'NOT VERIFIED';
const mean = (xs) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const pctChange = (a, b) => finite(a) && finite(b) && b !== 0 ? (a / b - 1) * 100 : null;
const linearForecast = (xs) => {
  const n = xs.length;
  if (n < 4) return null;
  const xm = (n - 1) / 2, ym = mean(xs);
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (i - xm) * (xs[i] - ym); den += (i - xm) ** 2; }
  const slope = den ? num / den : 0;
  return { next: ym + slope * (n - xm), slope };
};
const ENGINE_DEFS = [
  { id:'GE01', name:'總體經濟預測引擎', department:'全球總體經濟部', purpose:'以已公布的歷史總體指標建立透明基準趨勢；不是官方預測。', inputs:'GDP_REAL_GROWTH、CPI_INFLATION、UNEMPLOYMENT_RATE 等時間序列。' },
  { id:'GE02', name:'即時經濟監測引擎', department:'全球總體經濟部', purpose:'整理最新高頻／月度／季度指標的時間戳與覆蓋度；不把 nowcast 冒充官方統計。', inputs:'具 frequency、period、country、source 的近期指標。' },
  { id:'GE03', name:'經濟情緒與預期引擎', department:'全球總體經濟部', purpose:'彙整已由合格 NLP 流程產生的情緒分數；不自行捏造新聞情緒。', inputs:'documents[].sentiment_score 及可追溯來源。' },
  { id:'GE04', name:'政府預算執行審計引擎', department:'政府財政審計部', purpose:'比較預算額、實際支出及執行率，產生查核線索而非違法結論。', inputs:'BUDGET_AMOUNT、ACTUAL_EXPENDITURE。' },
  { id:'GE05', name:'稅收與國債分析引擎', department:'稅收與債務審計部', purpose:'分析稅收變化、債務負擔及利息／成長差異。', inputs:'TAX_REVENUE、DEBT_GDP_PCT、INTEREST_RATE、NOMINAL_GDP_GROWTH。' },
  { id:'GE06', name:'產業與企業財務引擎', department:'產業與企業審計部', purpose:'比較企業營收成長、營業利潤率及資產指標；受公開資料覆蓋限制。', inputs:'企業／產業的 REVENUE、OPERATING_PROFIT、TOTAL_ASSETS。' },
  { id:'GE07', name:'國際貿易與供應鏈引擎', department:'產業與企業審計部', purpose:'分析貿易夥伴集中度及進出口結構。', inputs:'tradeFlows：reporter、partner、export_value、import_value。' },
  { id:'GE08', name:'政策因果推理引擎', department:'政策效益研究部', purpose:'在具備處置組、對照組及前後期資料時估計差異中的差異；必須檢查識別假設。', inputs:'policyObservations：group、phase、outcome。' },
  { id:'GE09', name:'經濟風險傳導引擎', department:'風險與綜合審計部', purpose:'根據有來源支持的風險關聯邊計算節點加權曝險；不將關聯宣稱為因果。', inputs:'riskEdges：from、to、weight、source。' },
  { id:'GE10', name:'經濟異常偵測引擎', department:'風險與綜合審計部', purpose:'以中位數與 MAD 偵測時間序列離群值，僅產生待查核線索。', inputs:'至少 6 筆同國家、同指標歷史觀測。' },
  { id:'GE11', name:'經濟情境模擬引擎', department:'政策效益研究部', purpose:'依明確輸入的基準值及衝擊幅度計算機械式敏感度，不是預測。', inputs:'scenario.baseline 與 scenario.shocks。' },
  { id:'GE12', name:'綜合審計證據覆核引擎', department:'風險與綜合審計部', purpose:'比對同國家、指標、期間的多來源數值，揭示差異及來源缺口。', inputs:'相同觀測鍵的多來源紀錄及來源狀態。' }
];
export const GLOBAL_ECONOMIC_ENGINES = Object.freeze(ENGINE_DEFS.map((x) => Object.freeze({...x})));
export const GLOBAL_ECONOMIC_ENGINE_VERSION = '1.0.0';

function runOne(def, data, opts) {
  const country = opts.country || null;
  if (def.id === 'GE01') {
    const indicator = opts.indicator || 'GDP_REAL_GROWTH';
    const rows = recordsFor(data, country, indicator);
    const fit = linearForecast(rows.map((r) => r.value));
    if (!fit) return result(def.id,'REQUIRES_TEST','歷史觀測不足，至少需要四期同口徑資料。',{observations:rows.length},['線性趨勢僅為基準參考，不是官方預測。']);
    return result(def.id,provenance(rows),'已計算線性趨勢基準值。',{indicator,observations:rows.length,last_period:rows.at(-1).period,trend_slope_per_period:fit.slope,illustrative_next_value:fit.next},['不得解讀為官方預測或因果結論。'],rows.map(r=>({period:r.period,source:r.source?.url||null})));
  }
  if (def.id === 'GE02') {
    const rows = arr(data.observations).filter(r => (!country || r.country===country) && finite(r.value)).sort(sortPeriod);
    if (!rows.length) return result(def.id,'NOT VERIFIED','沒有可用的近期經濟觀測資料。');
    const latestPeriod = rows.at(-1).period;
    const latest = rows.filter(r=>r.period===latestPeriod);
    return result(def.id,provenance(latest),'已整理最新資料期的指標覆蓋情況；尚未形成 GDP 即時估計。',{latest_period:latestPeriod,latest_indicator_count:latest.length,indicators:[...new Set(latest.map(r=>r.indicator))],frequencies:[...new Set(latest.map(r=>r.frequency).filter(Boolean))]},['不同頻率及統計口徑不可直接加總。'],latest.map(r=>({indicator:r.indicator,source:r.source?.url||null})));
  }
  if (def.id === 'GE03') {
    const docs = arr(data.documents).filter(d=>(!country||d.country===country)&&finite(d.sentiment_score));
    if (!docs.length) return result(def.id,'NOT VERIFIED','沒有經驗證的文件情緒分數；不會自行分析或虛構新聞情緒。');
    const scores=docs.map(d=>d.sentiment_score);
    return result(def.id,provenance(docs),'已彙整外部 NLP 流程提供的情緒分數。',{document_count:docs.length,mean_sentiment:mean(scores),min:Math.min(...scores),max:Math.max(...scores)},['情緒分數的模型、語言、取樣及偏誤需另行驗證。'],docs.map(d=>({period:d.period,source:d.source?.url||null})));
  }
  if (def.id === 'GE04') {
    const budgets=recordsFor(data,country,'BUDGET_AMOUNT'), actuals=recordsFor(data,country,'ACTUAL_EXPENDITURE');
    const keys=new Set(budgets.map(r=>r.period)); const rows=[...keys].map(period=>({period,budget:budgets.find(r=>r.period===period)?.value,actual:actuals.find(r=>r.period===period)?.value})).filter(r=>finite(r.budget)&&finite(r.actual)&&r.budget!==0);
    if(!rows.length) return result(def.id,'REQUIRES_TEST','缺少同期間、同幣別及同範圍的預算與實際支出資料。');
    const latest=rows.at(-1);
    return result(def.id,provenance([...budgets,...actuals]),'已計算預算執行率。',{period:latest.period,budget:latest.budget,actual:latest.actual,execution_rate_pct:latest.actual/latest.budget*100},['執行率偏離不等於浪費或違法；須核對預算範圍、會計基礎及決算資料。'],rows.map(r=>({period:r.period})));
  }
  if (def.id === 'GE05') {
    const debt=recordsFor(data,country,'DEBT_GDP_PCT'), interest=recordsFor(data,country,'EFFECTIVE_INTEREST_RATE_PCT'), growth=recordsFor(data,country,'NOMINAL_GDP_GROWTH_PCT'), tax=recordsFor(data,country,'TAX_REVENUE');
    const d=debt.at(-1), i=interest.at(-1), g=growth.at(-1), t=tax.at(-1);
    if(!d) return result(def.id,'REQUIRES_TEST','缺少政府債務占 GDP 比率資料。');
    const complete=[d,i,g].every(Boolean);
    return result(def.id,provenance([d,...(i?[i]:[]),...(g?[g]:[]),...(t?[t]:[])]),'已整理債務與稅收指標。',{debt_gdp_pct:d.value,effective_interest_rate_pct:i?.value??null,nominal_gdp_growth_pct:g?.value??null,interest_growth_spread_pp:i&&g?i.value-g.value:null,tax_revenue_latest:t?.value??null},[complete?'利率減名目成長率僅是債務動態的其中一項，仍須納入初級收支、期限及幣別。':'資料不完整，不能計算完整債務動態。'],[d,i,g,t].filter(Boolean).map(r=>({indicator:r.indicator,period:r.period,source:r.source?.url||null})));
  }
  if (def.id === 'GE06') {
    const rows=arr(data.observations).filter(r=>(!country||r.country===country)&&r.entity&&finite(r.value)&&['REVENUE','OPERATING_PROFIT','TOTAL_ASSETS'].includes(r.indicator));
    const entities=[...new Set(rows.map(r=>r.entity))];
    if(!rows.length) return result(def.id,'REQUIRES_TEST','缺少可辨識企業及財務指標的公開資料。');
    const summary=entities.map(entity=>{const rr=rows.filter(r=>r.entity===entity);const rev=rr.filter(r=>r.indicator==='REVENUE').sort(sortPeriod);const op=rr.filter(r=>r.indicator==='OPERATING_PROFIT').sort(sortPeriod);const lastRev=rev.at(-1),prevRev=rev.at(-2),lastOp=op.at(-1);return {entity,latest_period:lastRev?.period??null,revenue_growth_pct:lastRev&&prevRev?pctChange(lastRev.value,prevRev.value):null,operating_margin_pct:lastRev&&lastOp&&lastRev.value!==0?lastOp.value/lastRev.value*100:null};});
    return result(def.id,provenance(rows),'已計算可取得企業的營收成長及營業利潤率。',{entity_count:entities.length,entities:summary},['企業資料涵蓋率及合併／個體財報口徑必須另行標記。'],rows.map(r=>({entity:r.entity,period:r.period,source:r.source?.url||null})));
  }
  if (def.id === 'GE07') {
    const flows=arr(data.tradeFlows).filter(r=>(!country||r.reporter===country)&&finite(r.export_value)&&r.export_value>=0);
    if(!flows.length) return result(def.id,'REQUIRES_TEST','缺少同一報告國及期間的貿易夥伴出口資料。');
    const period=flows.map(r=>r.period).sort().at(-1), latest=flows.filter(r=>r.period===period), total=latest.reduce((s,r)=>s+r.export_value,0);
    const hhi=total>0?latest.reduce((s,r)=>s+(r.export_value/total)**2,0):null;
    return result(def.id,provenance(latest),'已計算出口夥伴集中度。',{reporter:country||latest[0].reporter,period,partner_count:latest.length,export_total:total,partner_hhi:hhi},['貿易集中度不等於供應鏈脆弱度；需搭配進口依賴、替代性及商品分類。'],latest.map(r=>({partner:r.partner,source:r.source?.url||null})));
  }
  if (def.id === 'GE08') {
    const p=arr(data.policyObservations), avg=(group,phase)=>mean(p.filter(r=>r.group===group&&r.phase===phase&&finite(r.outcome)).map(r=>r.outcome));
    const tp=avg('treatment','pre'), tq=avg('treatment','post'), cp=avg('control','pre'), cq=avg('control','post');
    if([tp,tq,cp,cq].some(v=>v===null)) return result(def.id,'REQUIRES_TEST','差異中的差異分析需要處置組及對照組各自具備前期與後期觀測。');
    const estimate=(tq-tp)-(cq-cp);
    return result(def.id,p.every(r=>sourceVerified(r))?'CONFIRMED':'NOT VERIFIED','已計算差異中的差異估計值；因果解釋尚待識別假設檢驗。',{treatment_pre:tp,treatment_post:tq,control_pre:cp,control_post:cq,did_estimate:estimate},['須檢驗平行趨勢、組別選擇、同期政策、溢出效果及樣本組成；目前僅為估計量。']);
  }
  if (def.id === 'GE09') {
    const edges=arr(data.riskEdges).filter(e=>e.from&&e.to&&finite(e.weight)&&sourceVerified(e));
    if(!edges.length) return result(def.id,'NOT VERIFIED','沒有具來源驗證的風險關聯資料。');
    const degree={}; for(const e of edges){degree[e.from]=(degree[e.from]||0)+Math.abs(e.weight);degree[e.to]=(degree[e.to]||0)+Math.abs(e.weight);}
    return result(def.id,'CONFIRMED','已依提供的關聯邊計算加權節點曝險。',{edge_count:edges.length,node_exposure:degree},['邊的權重與方向必須有方法及來源；網絡關聯不代表因果傳導。'],edges.map(e=>({from:e.from,to:e.to,source:e.source.url})));
  }
  if (def.id === 'GE10') {
    const indicator=opts.indicator||'GDP_REAL_GROWTH', rows=recordsFor(data,country,indicator);
    if(rows.length<6) return result(def.id,'REQUIRES_TEST','離群偵測至少需要六期同口徑歷史資料。',{observations:rows.length});
    const xs=rows.map(r=>r.value).slice(0,-1).sort((a,b)=>a-b), med=xs.length%2?xs[(xs.length-1)/2]:(xs[xs.length/2-1]+xs[xs.length/2])/2;
    const dev=xs.map(x=>Math.abs(x-med)).sort((a,b)=>a-b), mad=dev.length%2?dev[(dev.length-1)/2]:(dev[dev.length/2-1]+dev[dev.length/2])/2;
    const latest=rows.at(-1), robustZ=mad===0?null:0.6745*(latest.value-med)/mad;
    return result(def.id,provenance(rows),'已對最新一期計算 MAD 離群指標。',{indicator,latest_period:latest.period,latest_value:latest.value,baseline_median:med,mad,robust_z:robustZ,flagged:robustZ===null?null:Math.abs(robustZ)>=3.5},['離群只代表值得查核，不代表資料錯誤、舞弊或違法。'],rows.map(r=>({period:r.period,source:r.source?.url||null})));
  }
  if (def.id === 'GE11') {
    const base=data.scenario?.baseline, shocks=data.scenario?.shocks;
    if(!base||!shocks||!Object.keys(shocks).length) return result(def.id,'REQUIRES_TEST','請提供明確的基準值及各變數衝擊幅度；本引擎不自行設定情境。');
    const metrics={}; for(const k of Object.keys(shocks)){if(finite(base[k])&&finite(shocks[k]))metrics[k]={baseline:base[k],shock:shocks[k],scenario_value:base[k]+shocks[k]};}
    if(!Object.keys(metrics).length) return result(def.id,'REQUIRES_TEST','沒有可計算的數值型基準與衝擊配對。');
    return result(def.id,'NOT VERIFIED','已完成輸入假設的機械式敏感度計算。',metrics,['此為算術情境，不是結構性經濟模型、機率預測或政策因果效果。']);
  }
  if (def.id === 'GE12') {
    const rows=arr(data.observations).filter(r=>(!country||r.country===country)&&finite(r.value)&&r.indicator&&r.period);
    const groups=new Map(); for(const r of rows){const k=[r.country,r.indicator,r.period,r.unit||''].join('|');if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
    const comparisons=[...groups.entries()].filter(([,v])=>v.length>=2).map(([key,v])=>{const values=v.map(x=>x.value),min=Math.min(...values),max=Math.max(...values);return {key,source_count:v.length,min,max,absolute_difference:max-min,relative_difference_pct:min===0?null:(max-min)/Math.abs(min)*100,sources:v.map(x=>({name:x.source?.name||null,url:x.source?.url||null,status:x.source?.status||'NOT VERIFIED'}))};});
    if(!comparisons.length) return result(def.id,'REQUIRES_TEST','沒有相同國家、指標、期間及單位的多來源資料可供勾稽。');
    return result(def.id,comparisons.every(c=>c.sources.every(s=>s.status==='CONFIRMED'&&s.url))?'CONFIRMED':'NOT VERIFIED','已完成跨來源數值勾稽；差異需回查定義及修訂紀錄。',{comparison_count:comparisons.length,comparisons},['來源差異可能來自基期、季調、會計口徑、修訂或匯率，不可直接視為舞弊。']);
  }
  return result(def.id,'BLOCKED','未知引擎。');
}
export function runGlobalEconomicEngines(data = {}, options = {}) {
  return { version:GLOBAL_ECONOMIC_ENGINE_VERSION, executed_at:new Date().toISOString(), results:GLOBAL_ECONOMIC_ENGINES.map(def=>runOne(def,data,options)) };
}
