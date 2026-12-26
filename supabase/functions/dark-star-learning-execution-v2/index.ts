import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const VERSION = "1.0.0";
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/+$/, "");
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SUPABASE_SECRET_KEY") || "";
const CORS = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type","Access-Control-Allow-Methods":"GET,POST,OPTIONS","Content-Type":"application/json; charset=utf-8"};
const json = (data: unknown, status=200) => new Response(JSON.stringify(data), {status, headers:CORS});
const headers = () => ({"Content-Type":"application/json","apikey":SERVICE_KEY,"Authorization":`Bearer ${SERVICE_KEY}`});
async function call(path:string, body:unknown) { const r=await fetch(`${SUPABASE_URL}/functions/v1/${path}`,{method:"POST",headers:headers(),body:JSON.stringify(body)}); const text=await r.text(); let data:unknown; try{data=text?JSON.parse(text):null}catch{data=text}; return {ok:r.ok,status:r.status,data}; }
function textOf(data:unknown):string { if(typeof data === "string") return data; if(!data || typeof data !== "object") return ""; const o=data as Record<string,unknown>; for(const k of ["content","text","reply","answer","output","response","artifact"]){if(typeof o[k]==="string" && String(o[k]).trim()) return String(o[k]);} for(const k of ["result","data","message"]){const v=textOf(o[k]);if(v)return v;} return ""; }
Deno.serve(async(req)=>{
  if(req.method==="OPTIONS") return new Response("ok",{headers:CORS});
  if(req.method==="GET") return json({success:true,service:"dark-star-learning-execution-v2",version:VERSION,ai_gateway:"/ai-gateway",sandbox:"/dark-star-sandbox",promotion:"/technical-dark-star/learning/promote"});
  if(req.method!=="POST") return json({success:false,error:"METHOD_NOT_ALLOWED"},405);
  let body:Record<string,unknown>; try{body=await req.json()}catch{return json({success:false,error:"INVALID_JSON"},400)}
  const task=String(body.task||body.prompt||body.message||"").trim(); if(!task)return json({success:false,error:"TASK_REQUIRED"},400);
  const trace:unknown[]=[];
  const gateway=await call("ai-gateway",{task,prompt:`你是 AIVAULT 技術學習推理提供者。請分析並提出可驗證的實作方案。任務：\n${task}`,source:"dark-star-learning-execution-v2",agent_id:"technical-dark-star"});
  trace.push({stage:"ai_gateway",ok:gateway.ok,status:gateway.status});
  if(!gateway.ok)return json({success:false,stage:"ai_gateway",trace,error:gateway.data},502);
  const artifact=textOf(gateway.data); if(!artifact)return json({success:false,stage:"artifact",trace,error:"AI Gateway 沒有回傳可用內容",raw:gateway.data},502);
  const sandbox=await call("dark-star-sandbox",{task,content:artifact,message:task,source:"technical-dark-star"});
  trace.push({stage:"sandbox_verification",ok:sandbox.ok,status:sandbox.status});
  const verified=Boolean(sandbox.ok && sandbox.data && typeof sandbox.data === "object" && ((sandbox.data as Record<string,unknown>).success===true || (sandbox.data as Record<string,unknown>).verified===true));
  const promotion=await call("technical-dark-star/learning/promote",{memory_type:"autonomous_execution",title:`學習方案：${task.slice(0,100)}`,content:JSON.stringify({task,artifact,sandbox:sandbox.data,verified},null,2),confidence:verified?0.9:0.6,success:verified,active:true});
  trace.push({stage:"learning_promotion",ok:promotion.ok,status:promotion.status});
  return json({success:verified,service:"dark-star-learning-execution-v2",version:VERSION,agent_id:"technical-dark-star",task,artifact,sandbox:sandbox.data,promotion:promotion.data,trace},verified?200:502);
});
