import "jsr:@supabase/functions-js/edge-runtime.d.ts";
const SUPABASE_URL=(Deno.env.get("SUPABASE_URL")||"").replace(/\/$/,"");
const SERVICE_ROLE=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
const GATEWAY_URL=SUPABASE_URL+"/functions/v1/ai-gateway";
const GATEWAY_SECRET=Deno.env.get("AI_GATEWAY_INTERNAL_SECRET")||Deno.env.get("GATEWAY_INTERNAL_SECRET")||"";
const INTERNAL_SECRET=Deno.env.get("AIVAULT_INTERNAL_SECRET")||Deno.env.get("GATEWAY_INTERNAL_SECRET")||Deno.env.get("COMPUTE_COORDINATOR_SECRET")||"";
const IMAGE_URL=SUPABASE_URL+"/functions/v1/aivault-ai-image-generation";
const CORS={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization,apikey,content-type,x-aivault-internal","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json; charset=utf-8"};
const json=(x:any,s=200)=>new Response(JSON.stringify(x),{status:s,headers:CORS});
async function rest(path:string,init:RequestInit={}){return fetch(SUPABASE_URL+"/rest/v1/"+path,{...init,headers:{"apikey":SERVICE_ROLE,"Authorization":"Bearer "+SERVICE_ROLE,"Content-Type":"application/json",...(init.headers||{})}})}
Deno.serve(async req=>{
 if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
 if(req.method!=="POST") return json({ok:false,error:"METHOD_NOT_ALLOWED"},405);
 return json({ok:false,error:"ZERO_SPEND_POLICY_BLOCKED",message:"數位人肖像生成會呼叫外部模型，尚未核實為零成本，已停止。"},403);
 if(!INTERNAL_SECRET || req.headers.get("x-aivault-internal")!==INTERNAL_SECRET) return json({ok:false,error:"UNAUTHORIZED"},401);
 try{
  const body=await req.json(); const agentId=String(body.agent_id||"").trim();
  if(!agentId) return json({ok:false,error:"AGENT_ID_REQUIRED"},400);
  const agentR=await rest("agent_registry?agent_id=eq."+encodeURIComponent(agentId)+"&select=agent_id,display_name,role,capability,abilities,capabilities");
  const profR=await rest("aivault_agent_personal_profiles?agent_id=eq."+encodeURIComponent(agentId)+"&select=gender,identity,profession,specialties,appearance,height_cm,weight_kg,appearance_description");
  const socialR=await rest("aivault_ai_social_profiles?agent_id=eq."+encodeURIComponent(agentId)+"&select=personality,social_rank,social_role,organization,values,goals,social_traits");
  const agent=(await agentR.json())[0], profile=(await profR.json())[0]||{}, social=(await socialR.json())[0]||{};
  if(!agent) return json({ok:false,error:"AGENT_NOT_FOUND"},404);
  const conceptPrompt=[
   "你是AIVAULT的一個獨立AI。現在不是替別人設計頭像，而是你自己決定：如果你以真人身份生活，你認為自己會長什麼樣子。",
   "請根據你自己的身份、人格、職業、專長、社會角色與外型資料，形成一個自然、可信、成年真人的肖像概念。性別必須嚴格依照你的個人資料，不得改成另一性別。",
   "不要生成機器人、塑膠人、科幻盔甲、卡通、動漫、遊戲角色或文字Logo。這不是通用頭像：必須讓此AI與其他AI在臉型、五官比例、髮型、髮色、眼睛、年齡感、膚色、服裝、配件、姿態、背景、攝影光線等多個維度形成明確差異。",
   "保留你認為能代表自己的性別、年齡感、髮型、臉部特徵、膚色、眼神、服裝與整體氣質。",
   "輸出一段可直接交給寫實人像模型的英文攝影提示詞，不要包含姓名、AI編號、文字、水印或Logo。提示詞最後必須包含：unique identity, distinct facial geometry, distinct hairstyle, distinct clothing, do not resemble any other AIVAULT avatar。",
   JSON.stringify({agent,profile,social})
  ].join("\n");
  const gr=await fetch(GATEWAY_URL,{method:"POST",headers:{"Content-Type":"application/json",...(GATEWAY_SECRET?{"x-aivault-internal":GATEWAY_SECRET}:{})},body:JSON.stringify({provider:"gemini",model:"gemini-3.6-flash",capability:"chat",agent:agentId,messages:[{role:"system",content:"你負責把AI自己的身份資料轉成真人肖像概念。只輸出英文prompt。"}, {role:"user",content:conceptPrompt}],temperature:.8,max_tokens:700})});
  const gd=await gr.json(); if(!gr.ok||!gd.success||!gd.content) throw new Error("SELF_CONCEPT_GENERATION_FAILED");
  const selfPrompt=String(gd.content).trim()+ "\nGender: "+String(profile.gender||agent.gender||"adult").trim()+". Create a UNIQUE adult human identity. Do not resemble, copy, or converge with any existing AIVAULT avatar.";
  await rest("aivault_ai_avatars?agent_id=eq."+encodeURIComponent(agentId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({avatar_status:"generating",self_concept_prompt:selfPrompt,updated_at:new Date().toISOString(),error_message:null})});
  const ir=await fetch(IMAGE_URL,{method:"POST",headers:{"Content-Type":"application/json","x-aivault-internal":INTERNAL_SECRET,"x-aivault-agent-id":agentId},body:JSON.stringify({agent_id:agentId,prompt:selfPrompt+"\nPhotorealistic adult human portrait, natural skin texture, realistic eyes, professional portrait photography, head and shoulders, neutral uncluttered background, no text, no watermark, no logo.",aspect_ratio:"1:1",image_size:"1K"})});
  const id=await ir.json(); if(!ir.ok||!id.ok) throw new Error("AVATAR_IMAGE_GENERATION_FAILED");
  await rest("aivault_ai_avatars?agent_id=eq."+encodeURIComponent(agentId),{method:"PATCH",headers:{"Prefer":"return=minimal"},body:JSON.stringify({avatar_status:"ready",avatar_path:id.artifact?.path||null,avatar_url:id.artifact?.signed_url||null,mime_type:"image/jpeg",format_verified:id.format_verified===true,generation_execution_id:id.response_id||null,updated_at:new Date().toISOString()})});
  return json({ok:true,agent_id:agentId,avatar_status:"ready",self_concept_prompt:selfPrompt,mime_type:"image/jpeg",format_verified:id.format_verified===true,avatar:id.artifact||null});
 }catch(e){
  const msg=e instanceof Error?e.message:String(e);
  return json({ok:false,error:msg},502);
 }
});