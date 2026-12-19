import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, apikey, authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const OFFICIAL = {
  law: "https://law.moj.gov.tw/",
  interpretation: "https://cons.judicial.gov.tw/",
  case: "https://judgment.judicial.gov.tw/",
};

const LAW_PCODE: Record<string,string> = {
  "民法":"B0000001",
  "刑法":"C0000001",
  "中華民國憲法":"A0000001",
  "憲法":"A0000001",
  "行政程序法":"A0030055",
  "行政訴訟法":"A0030154",
  "國家賠償法":"I0020002",
  "公司法":"J0080001",
  "勞動基準法":"N0030001",
  "著作權法":"E0040007",
  "個人資料保護法":"I0050021",
  "消費者保護法":"D0050001",
  "政府採購法":"A0030057",
  "憲法訴訟法":"A0030159"
};

function json(body: unknown, status=200){ return new Response(JSON.stringify(body), {status, headers:CORS}); }
function text(v: unknown){ return typeof v === "string" ? v.trim() : ""; }
function escHtml(s:string){ return s.replace(/[&<>\"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]!)); }
function stripHtml(html:string){
  return html.replace(/<script[\s\S]*?<\/script>/gi," ").replace(/<style[\s\S]*?<\/style>/gi," ").replace(/<[^>]+>/g," ").replace(/&nbsp;/gi," ").replace(/&amp;/gi,"&").replace(/&#39;/gi,"'").replace(/&quot;/gi,'"').replace(/\s+/g," ").trim();
}
function articleFromQuery(q:string){ const m=q.match(/第\s*(\d+)\s*條/); return m?Number(m[1]):null; }
function lawName(q:string){
  const names=Object.keys(LAW_PCODE).sort((a,b)=>b.length-a.length);
  return names.find(n=>q.includes(n)) || "";
}
function interpretationNo(q:string){
  const m=q.match(/(?:釋字|解釋(?:第)?)[\s第]*(\d+)\s*(?:號)?/); return m?Number(m[1]):null;
}
function sectionize(s:string){
  const out:string[]=[];
  const re=/(解釋爭點|解釋文|理由書|主文|理由|裁判全文|相關法令)/g;
  let m:RegExpExecArray|null; let last=0;
  while((m=re.exec(s))){ if(m.index>last) out.push(s.slice(last,m.index).trim()); out.push(m[1]); last=re.lastIndex; }
  if(last<s.length) out.push(s.slice(last).trim());
  return out.filter(Boolean);
}
async function fetchOfficial(url:string){
  const r=await fetch(url,{headers:{"User-Agent":"AIVAULT-Teaching-Assistant/1.0","Accept":"text/html,application/xhtml+xml"},redirect:"follow"});
  const html=await r.text();
  if(!r.ok) throw new Error(`OFFICIAL_HTTP_${r.status}`);
  return {url: r.url || url, html};
}
async function handle(q:string, kind:string){
  if(kind === "interpretation"){
    const no=interpretationNo(q);
    if(no){
      const url=`https://cons.judicial.gov.tw/jcc/zhtw/jep03/show?expno=${no}`;
      const {html}=await fetchOfficial(url);
      const content=stripHtml(html);
      return {success:true,source:"司法院憲法法庭",kind,title:`釋字第${no}號解釋`,official_url:url,content,sections:sectionize(content)};
    }
    const url="https://cons.judicial.gov.tw/jcc/zhtw/";
    const {html}=await fetchOfficial(url);
    return {success:true,source:"司法院憲法法庭",kind,title:"司法院憲法法庭官方查詢",official_url:url,content:stripHtml(html),sections:[]};
  }
  if(kind === "law"){
    const name=lawName(q); const article=articleFromQuery(q);
    let url="";
    if(name && LAW_PCODE[name]) url=`https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=${LAW_PCODE[name]}`;
    else url=`https://law.moj.gov.tw/LawContent/LawSearch.aspx?t=A&dd=${encodeURIComponent(q)}&k1=${encodeURIComponent(q)}`;
    const {html}=await fetchOfficial(url);
    let content=stripHtml(html);
    if(article){
      const re=new RegExp(`第\\s*${article}\\s*條[\\s\\S]{0,6000}`);
      const m=content.match(re); if(m) content=m[0];
    }
    return {success:true,source:"全國法規資料庫",kind,title:name?(article?`${name} 第${article}條`:name):q,official_url:url,content,article,law:name,sections:[]};
  }
  if(kind === "case"){
    const url=`https://judgment.judicial.gov.tw/FJUD/default.aspx?kw=${encodeURIComponent(q)}`;
    const {html}=await fetchOfficial(url);
    return {success:true,source:"司法院裁判書查詢",kind,title:q,official_url:url,content:stripHtml(html),sections:[]};
  }
  throw new Error("UNSUPPORTED_KIND");
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
  if(req.method!=="POST") return json({success:false,error:"METHOD_NOT_ALLOWED"},405);
  try{
    const b=await req.json(); const q=text(b.query||b.question); const kind=text(b.kind)||"web";
    if(!q) return json({success:false,error:"QUERY_REQUIRED"},400);
    if(!["law","interpretation","case"].includes(kind)) return json({success:false,error:"OFFICIAL_KIND_REQUIRED"},400);
    const result=await handle(q,kind); return json(result);
  }catch(e){ return json({success:false,error:"OFFICIAL_FETCH_FAILED",message:e instanceof Error?e.message:String(e)},502); }
});