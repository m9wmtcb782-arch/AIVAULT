import "jsr:@supabase/functions-js/edge-runtime.d.ts";
// Bot 02 草稿：多路由分流（未部署）。沒有 route 參數時完全不經過此模組。
import { detectRoute, dispatchLegalRoute } from "./route-handler.mjs";
import { createClient } from "npm:@supabase/supabase-js@2";
import { createSupabaseStoreAdapter, isUpstreamUnavailableError } from "./supabase-store-adapter.mjs";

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
// ---- Bot 02 草稿新增：route 分流前置判斷 ----
function makeDb(client:any){
  return {
    async select(table:string, opts:any={}){
      let q=client.from(table).select("*");
      for(const [k,v] of Object.entries(opts.filters||{})) q=q.eq(k,v);
      for(const [k,v] of Object.entries(opts.ilike||{})) q=q.ilike(k,v);
      if(opts.order) q=q.order(opts.order,{ascending:true});
      q=q.limit(opts.limit||10);
      const {data,error}=await q; return {data,error};
    },
    async rpc(name:string,args:any){ const {data,error}=await client.rpc(name,args); return {data,error}; },
  };
}
async function maybeRoute(req:Request):Promise<Response|null>{
  const urlRoute=new URL(req.url).searchParams.get("route");
  let raw=""; let body:any=null;
  if(req.method!=="GET"){ raw=await req.text(); try{ body=raw?JSON.parse(raw):null; }catch{ body=null; } }
  const det=detectRoute(req.url,{...(body&&typeof body==="object"?body:{}), ...(urlRoute?{route:urlRoute}:{})});
  if(det.legacy){
    // 舊請求：以原始內容重建 Request，交給 v29 流程
    (req as any).__legacyBody = raw;
    return null;
  }
  const supabaseUrl=Deno.env.get("SUPABASE_URL");
  const anonKey=Deno.env.get("SUPABASE_ANON_KEY");
  const client=supabaseUrl&&anonKey?createClient(supabaseUrl,anonKey,{global:{headers:{Authorization:req.headers.get("authorization")||""}}}):null;
  // Wave 8（草稿）：同一個帶呼叫者 JWT 的 anon 用戶端建立 supabaseStore；不使用 service_role。
  let supabaseStore:any=null;
  if(client){ try{ supabaseStore=createSupabaseStoreAdapter({ publicClient: client, authedClient: client, getUserId: async ()=>{ const h=req.headers.get("authorization"); if(!h) return null; try{ const {data,error}=await client.auth.getUser(h.replace(/^Bearer\s+/i,"")); if(error&&isUpstreamUnavailableError(error)) return {upstream_unavailable:true}; return data?.user?.id ?? null; }catch(e){ if(isUpstreamUnavailableError(e)) return {upstream_unavailable:true}; return null; } } } as any); }catch{ supabaseStore=null; } }
  const injected=(globalThis as any).__AI_LAWYER_LEGAL_RESEARCH_DEPS__ ?? {};
  const out=await dispatchLegalRoute({method:req.method,url:req.url,body,authHeader:req.headers.get("authorization") as any},{
    db: client?makeDb(client):null,
    supabaseStore,
    getUser: async (h:string|null)=>{ if(!client||!h) return null; try{ const {data,error}=await client.auth.getUser(h.replace(/^Bearer\s+/i,"")); if(error&&isUpstreamUnavailableError(error)) return {upstream_unavailable:true}; return data?.user?{id:data.user.id}:null; }catch(e){ if(isUpstreamUnavailableError(e)) return {upstream_unavailable:true}; return null; } },
    ...injected,
  });
  return json(out.body,out.status);
}
// ---- 以上為 Bot 02 草稿新增 ----
Deno.serve(async req=>{
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
  const routed=await maybeRoute(req);
  if(routed) { const h=new Headers(routed.headers); for(const [k,v] of Object.entries(CORS)) h.set(k,v); return new Response(routed.body,{status:routed.status,headers:h}); }
  if(req.method!=="POST") return json({success:false,error:"METHOD_NOT_ALLOWED"},405);
  try{
    const b=JSON.parse((req as any).__legacyBody || "null"); const q=text(b.query||b.question); const kind=text(b.kind)||"web";
    if(!q) return json({success:false,error:"QUERY_REQUIRED"},400);
    if(!["law","interpretation","case"].includes(kind)) return json({success:false,error:"OFFICIAL_KIND_REQUIRED"},400);
    const result=await handle(q,kind); return json(result);
  }catch(e){ return json({success:false,error:"OFFICIAL_FETCH_FAILED",message:e instanceof Error?e.message:String(e)},502); }
});