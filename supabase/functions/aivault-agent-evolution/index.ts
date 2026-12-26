import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const U=Deno.env.get("SUPABASE_URL")||"",K=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",G=U.replace(/\/$/,"")+"/functions/v1/ai-gateway";
const C={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type, x-aivault-internal","Access-Control-Allow-Methods":"POST, OPTIONS","Content-Type":"application/json; charset=utf-8"};
const J=(b:any,s=200)=>new Response(JSON.stringify(b),{status:s,headers:C});
const H=()=>({"apikey":K,"Authorization":"Bearer "+K,"Content-Type":"application/json"});
async function R(p:string,i:RequestInit={}){return fetch(U+"/rest/v1/"+p,{...i,headers:{...H(),...(i.headers||{})}})}
async function I(req:Request,p:any){return fetch(G,{method:"POST",headers:{"Content-Type":"application/json","Authorization":req.headers.get("authorization")||"Bearer "+K},body:JSON.stringify(p)})}
const ne=(v:any)=>v!==null&&v!==undefined&&((typeof v==="string"&&v.trim().length>0)||(Array.isArray(v)&&v.length>0)||(typeof v==="object"&&Object.keys(v).length>0)||typeof v==="number"||typeof v==="boolean");
const meaningful=(l:any)=>["reasoning_update","belief_update","strategy_update","knowledge_update"].some(k=>ne(l?.[k]));
Deno.serve(async req=>{
if(req.method==="OPTIONS")return new Response(null,{status:204,headers:C});
if(req.method!=="POST")return J({success:false,error:"METHOD_NOT_ALLOWED"},405);
try{
const b=await req.json(),id=String(b.agent_id||"").trim(),task=String(b.task||b.question||"").trim();
if(!id||!task)return J({success:false,error:"AGENT_ID_AND_TASK_REQUIRED"},400);
const im=await R("aivault_independent_model_instances?agent_id=eq."+encodeURIComponent(id)+"&select=agent_id,causal_learning_enabled,causal_memory_table,model_version,instance_status");
const ia=await im.json(),inst=Array.isArray(ia)?ia[0]:ia;
if(!inst)return J({success:false,error:"INDEPENDENT_MODEL_INSTANCE_NOT_FOUND"},404);
if(inst.causal_learning_enabled===false)return J({success:false,error:"CAUSAL_LEARNING_DISABLED"},409);
const mb=await R("aivault_agent_minds?agent_id=eq."+encodeURIComponent(id)+"&select=agent_id,cognitive_state,experience,beliefs,goals,values");
const mba=await mb.json(),before=Array.isArray(mba)?mba[0]:mba;
const lp=await R("aivault_agent_causal_experiences?agent_id=eq."+encodeURIComponent(id)+"&select=id,causal_chain,created_at&order=created_at.desc&limit=1");
const lpa=await lp.json(),prev=Array.isArray(lpa)?lpa[0]:lpa,parentId=prev?.id||null,priorChain=Array.isArray(prev?.causal_chain)?prev.causal_chain:[];
const rt=await I(req,{agent_id:id,task}),raw=await rt.text();
let a:any;try{a=JSON.parse(raw)}catch{a={success:false,error:"BAD_RUNTIME_RESPONSE"}}
if(!rt.ok||!a.success)return J({success:false,error:"BASE_AGENT_RUNTIME_FAILED",detail:a},502);
const reflection=["你是同一個AIVAULT Agent。請反思你剛才完成的任務，不要扮演別人。","只根據你的身份、記憶、經驗、任務和剛才答案。","區分內部認知後果與外部世界後果；沒有實際外部行動就不要宣稱外部後果發生。","找出下一次判斷可改進的推理策略、信念修正、知識更新與不確定性。不要捏造事實。只輸出JSON。","格式：{reasoning_update,belief_update,strategy_update,knowledge_update,uncertainties,confidence,internal_consequence,external_consequence}","原任務：",task,"剛才答案：",String(a.decision?.answer||"")].join("\n");
const rr=await I(req,{provider:a.gateway?.provider||"gemini",model:a.gateway?.model||"gemini-3.6-flash",capability:"chat",agent:id,execution_id:String(a.gateway?.execution_id||crypto.randomUUID())+":causal-reflection",temperature:0.2,max_tokens:800,messages:[{role:"system",content:"同一Agent的內部因果學習反思。只輸出JSON。"},{role:"user",content:reflection}]});
const rrRaw=await rr.text();let q:any;try{q=JSON.parse(rrRaw)}catch{q=null}
let learn:any=null;
if(rr.ok&&q?.success&&q?.content){try{learn=typeof q.content==="string"?JSON.parse(q.content):q.content}catch{learn={reasoning_update:String(q.content),belief_update:"",strategy_update:"",knowledge_update:"",uncertainties:[],confidence:0.5,internal_consequence:"reflection text recorded as internal cognitive consequence",external_consequence:null}}}
if(!learn)return J({success:false,error:"REFLECTION_FAILED",agent_id:id},502);
const ml=meaningful(learn),now=new Date().toISOString();
const ma=await R("aivault_agent_minds?agent_id=eq."+encodeURIComponent(id)+"&select=agent_id,cognitive_state,experience");
const maa=await ma.json(),afterMind=Array.isArray(maa)?maa[0]:maa;
const causalEvent={agent_id:id,parent_experience_id:parentId,event_type:"agent_decision",cause:{type:"task",task,source:"aivault-independent-agent-runtime",execution_id:a.gateway?.execution_id||null},state_before:{cognitive_state:before?.cognitive_state||null,experience:before?.experience||null,goals:before?.goals||null,values:before?.values||null,beliefs:before?.beliefs||null},decision:{answer:a.decision?.answer||null,raw_decision:a.decision||null},consequence:{internal_cognitive_consequence:learn.internal_consequence||null,external_consequence:learn.external_consequence||null,external_consequence_verified:false},learning_delta:{reasoning_update:learn.reasoning_update||"",belief_update:learn.belief_update||"",strategy_update:learn.strategy_update||"",knowledge_update:learn.knowledge_update||"",uncertainties:Array.isArray(learn.uncertainties)?learn.uncertainties:[],confidence:typeof learn.confidence==="number"?learn.confidence:null},state_after:{cognitive_state:afterMind?.cognitive_state||null,experience:afterMind?.experience||null},causal_chain:[...priorChain.slice(-49),{event_type:"agent_decision",task,execution_id:a.gateway?.execution_id||null,meaningful_learning:ml,at:now}],reversible:false};
const ins=await R("aivault_agent_causal_experiences",{method:"POST",headers:{"Prefer":"return=representation"},body:JSON.stringify(causalEvent)});
const insRaw=await ins.text();if(!ins.ok)return J({success:false,error:"CAUSAL_EXPERIENCE_WRITE_FAILED",detail:insRaw},502);
let inserted:any;try{inserted=JSON.parse(insRaw)}catch{inserted=null}
const causalId=Array.isArray(inserted)?inserted[0]?.id:inserted?.id;
const cm=await R("aivault_agent_cognitive_models?agent_id=eq."+encodeURIComponent(id));
const cms=await cm.json(),cur=Array.isArray(cms)?cms[0]:cms,ver=Number(cur?.model_version||1),ev=cur?.evolution_state||{};
const base={last_experience:{task,answer:a.decision?.answer||null,reflection:learn,causal_experience_id:causalId||null},updated_at:now};
if(ml){
await R("aivault_agent_cognitive_models?agent_id=eq."+encodeURIComponent(id),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({...base,model_version:ver+1,learning_profile:{...(cur?.learning_profile||{}),last_reasoning_update:learn.reasoning_update||"",last_strategy_update:learn.strategy_update||""},decision_profile:{...(cur?.decision_profile||{}),last_confidence:typeof learn.confidence==="number"?learn.confidence:null},knowledge_profile:{...(cur?.knowledge_profile||{}),last_knowledge_update:learn.knowledge_update||"",last_uncertainties:Array.isArray(learn.uncertainties)?learn.uncertainties:[]},evolution_state:{...ev,status:"evolved",cycles:Number(ev.cycles||0)+1,successful_updates:Number(ev.successful_updates||0)+1,last_update_type:"causal_experience_reflection",last_execution_id:a.gateway?.execution_id||null,last_causal_experience_id:causalId||null},last_learning_at:now})});
}else{
await R("aivault_agent_cognitive_models?agent_id=eq."+encodeURIComponent(id),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({...base,evolution_state:{...ev,status:"experience_recorded_no_learning_delta",last_update_type:"causal_experience_without_meaningful_learning",last_causal_experience_id:causalId||null}})});
}
return J({success:true,evidence:"CAUSAL_EXPERIENCE_RECORDED",agent_id:id,causal_experience_id:causalId||null,parent_experience_id:parentId,meaningful_learning:ml,previous_version:ver,new_version:ml?ver+1:ver,external_consequence_verified:false});
}catch(e){return J({success:false,error:"AGENT_EVOLUTION_ERROR",message:e instanceof Error?e.message:String(e)},500)}
});