import { buildLiveSystemInstruction } from "./live-system-instruction.js";
import { createClient } from "npm:@supabase/supabase-js@2";

const MODEL = "gemini-3.1-flash-live-preview";
const DEFAULT_VOICE = "Kore";
const DEFAULT_AGENT_ID = "technical-dark-star";
const MAX_CONTEXT_CHARS = 500000;
const COMPUTE_COORDINATOR_URL = "https://clcddygkaaqqtsbswgdf.supabase.co/functions/v1/aivault-compute-coordinator";
const VOICES = new Set(["Kore","Puck","Charon","Leda","Gacrux","Aoede","Orus","Zephyr","Fenrir","Achird","Sadachbia","Algieba","Algenib","Achernar","Zubenelgenubi","Sadaltager","Enceladus","Laomedeia","Schedar","Umbriel","Autonoe","Erinome","Callirrhoe","Iapetus","Despina","Rasalgethi","Alnilam","Pulcherrima","Vindemiatrix","Sulafat"]);

const containsMarkup=(s:string)=>{
  const t=String(s||"").trim().toLowerCase();
  return t.startsWith("<svg")||t.includes("<svg")||t.startsWith("<?xml")||t.includes("xmlns=")||(/^<\/?[a-z][^>]*>/i.test(t))||t.includes("<html")||t.includes("<body")||t.includes("<script")||t.includes("```");
};
const sanitizeOutput=(s:string)=>{
  const raw=String(s||"").trim();
  if(!raw) return "";
  if(containsMarkup(raw)) return "你好，我是暗星。請告訴我你要處理的事情。";
  return raw;
};
const cors = {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"GET, POST, OPTIONS"};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {status, headers:{...cors,"Content-Type":"application/json"}});

const getToken=(req:Request,url:URL)=>{
  const h=req.headers.get("authorization")||"";
  if(/^Bearer\s+/i.test(h)) return h.replace(/^Bearer\s+/i,"").trim();
  const protocols=(req.headers.get("sec-websocket-protocol")||"").split(",").map(v=>v.trim());
  const jwtProtocol=protocols.find(v=>v.startsWith("jwt-"));
  if(jwtProtocol) return jwtProtocol.slice(4).trim();
  return(url.searchParams.get("access_token")||"").trim(); // legacy clients only
};
const adminClient=()=>createClient(Deno.env.get("SUPABASE_URL")||"",Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",{auth:{autoRefreshToken:false,persistSession:false}});
const authenticate=async(token:string)=>{
  if(!token) throw new Error("AUTH_REQUIRED");
  const {data,error}=await adminClient().auth.getUser(token);
  if(error||!data.user) throw new Error("INVALID_AUTH");
  return data.user;
};
const ensureConversation=async(supabase:any,topicId:string,requestedId:string|null,agentId:string)=>{
  if(!topicId) throw new Error("TOPIC_ID_REQUIRED");
  if(requestedId){
    const {data,error}=await supabase.from("aivault_conversations").select("id,topic_id,agent_id,deleted_at").eq("id",requestedId).maybeSingle();
    if(error) throw new Error("MEMORY_CONVERSATION_READ_FAILED");
    if(data){
      if(data.deleted_at) throw new Error("CONVERSATION_DELETED");
      if(data.topic_id!==topicId||(data.agent_id||"")!==agentId) throw new Error("CONVERSATION_IDENTITY_MISMATCH");
      return data.id;
    }
  }
  const {data,error}=await supabase.from("aivault_conversations").select("id").eq("topic_id",topicId).eq("agent_id",agentId).is("deleted_at",null).order("updated_at",{ascending:false}).limit(1).maybeSingle();
  if(error) throw new Error("MEMORY_CONVERSATION_LOOKUP_FAILED");
  if(data) return data.id;
  const {data:created,error:createError}=await supabase.from("aivault_conversations").insert({topic_id:topicId,agent_id:agentId}).select("id").single();
  if(createError) throw new Error("MEMORY_CONVERSATION_CREATE_FAILED");
  return created.id;
};
const loadMemory=async(supabase:any,conversationId:string)=>{
  const {data,error}=await supabase.from("aivault_conversation_messages").select("role,content,created_at").eq("conversation_id",conversationId).is("deleted_at",null).order("created_at",{ascending:false}).limit(1000);
  if(error) throw new Error("MEMORY_READ_FAILED");
  const rows=(data||[]).reverse();
  const messages:any[]=[]; let chars=0;
  for(let i=rows.length-1;i>=0;i--){
    const row=rows[i],c=String(row.content||"");
    const add=c.length+20;
    if(chars+add>MAX_CONTEXT_CHARS&&messages.length) break;
    messages.unshift({role:row.role,content:c}); chars+=add;
  }
  return {messages,retained_messages:rows.length,context_chars:chars};
};
const waitForComputeSandbox=async(taskId:string,timeoutMs=90000)=>{
  const started=Date.now(); let last:any=null;
  while(Date.now()-started<timeoutMs){
    const dbx=adminClient();
    const tq=await dbx.from("compute_mesh_tasks").select("task_id,status,updated_at").eq("task_id",taskId).maybeSingle();
    if(tq.error)return{success:false,status:"ERROR",error:"COMPUTE_TASK_READ_FAILED"};
    const aq=await dbx.from("compute_mesh_assignments").select("assignment_id,node_id,status,progress,result,updated_at").eq("task_id",taskId).order("created_at",{ascending:true});
    if(aq.error)return{success:false,status:"ERROR",error:"COMPUTE_ASSIGNMENT_READ_FAILED"};
    const task=tq.data||null,assignments=aq.data||[]; last={task,assignments};
    if(task?.status==="COMPLETED"){const done=assignments.find((a:any)=>a.status==="COMPLETED"&&a.result!==null&&a.result!==undefined);return{success:true,status:"COMPLETED",task_id:taskId,worker:done?.node_id||assignments[0]?.node_id||null,assignments,result:done?.result??null};}
    if(task?.status==="FAILED"||task?.status==="CANCELLED")return{success:false,status:task.status,task_id:taskId,assignments};
    await new Promise(r=>setTimeout(r,2000));
  }
  return{success:false,status:last?.task?.status||"TIMEOUT",task_id:taskId,worker:last?.assignments?.[0]?.node_id||null,assignments:last?.assignments||[],error:"COMPUTE_SANDBOX_TIMEOUT"};
};
const dispatchComputeSandbox=async(args:any)=>{
  const a=args&&typeof args==="object"?args:{};
  const operation=String(a.operation||"").trim().toLowerCase();
  const allowed=new Set(["math_sum","reasoning","data_process","code_execution","inference","webgpu_compute","vision"]);
  if(!allowed.has(operation))return{success:false,error:"UNSUPPORTED_SANDBOX_OPERATION"};
  const taskId="darkstar-sandbox-"+crypto.randomUUID();
  const task={id:taskId,title:String(a.title||"Dark Star Compute Sandbox Task"),type:operation==="webgpu_compute"?"webgpu-compute":operation==="reasoning"?"reasoning":operation==="inference"?"inference":operation==="code_execution"?"code-execution":operation==="vision"?"vision":"compute",task_type:operation,priority:String(a.priority||"NORMAL").toUpperCase(),elements:Number(a.elements||0),iterations:Number(a.iterations||1),gpu_required:operation==="webgpu_compute",requirements:operation==="webgpu_compute"?{webgpu_required:true}:{},compute:{backend:operation==="webgpu_compute"?"webgpu":operation==="inference"?"model":operation==="reasoning"?"reasoning":"cpu",execution:"remote",sandbox:true,require_consent:true},input:{start:Number(a.start||1),end:Number(a.end||0),operation,description:String(a.description||"")}};
  const resp=await fetch(COMPUTE_COORDINATOR_URL,{method:"POST",headers:{"Content-Type":"application/json","x-aivault-internal":"dark-star-sandbox"},body:JSON.stringify({type:"task.create",task})});
  const data=await resp.json().catch(()=>({}));
  if(!resp.ok||data?.success!==true)return{success:false,error:data?.error||("COMPUTE_COORDINATOR_HTTP_"+resp.status)};
  const initial={success:true,sandbox:true,task_id:taskId,status:data.task?.status||"WAITING",task_type:operation,message:"工作已交給 AIVAULT Compute Sandbox，等待 Compute Mesh Worker 執行。"};
  const finalResult=await waitForComputeSandbox(taskId);
  return{...initial,...finalResult,status:finalResult.status||initial.status,message:finalResult.success&&finalResult.status==="COMPLETED"?"Compute Mesh Worker 已完成沙盒任務。":finalResult.error==="COMPUTE_SANDBOX_TIMEOUT"?"沙盒任務仍在 Compute Mesh 中等待或執行。":initial.message};
};
const persistTurn=async(supabase:any,conversationId:string,userText:string,assistantText:string)=>{
  const u=String(userText||"").trim(),a=sanitizeOutput(assistantText);
  if(u){const {error}=await supabase.from("aivault_conversation_messages").insert({conversation_id:conversationId,role:"user",content:u});if(error)throw new Error("MEMORY_USER_WRITE_FAILED");}
  if(a){const {error}=await supabase.from("aivault_conversation_messages").insert({conversation_id:conversationId,role:"assistant",content:a});if(error)throw new Error("MEMORY_ASSISTANT_WRITE_FAILED");}
  await supabase.from("aivault_conversations").update({updated_at:new Date().toISOString()}).eq("id",conversationId);
};


Deno.serve((req) => {
  if (req.method === "OPTIONS") return new Response("ok", {headers:cors});
  if ((req.headers.get("upgrade") || "").toLowerCase() !== "websocket") return json({success:true,service:"technical-dark-star-live-voice",model:MODEL,realtime:true});
  const url = new URL(req.url);
  const requestedVoice = url.searchParams.get("voice") || DEFAULT_VOICE;
  const agentId = (url.searchParams.get("agent_id") || DEFAULT_AGENT_ID).trim() || DEFAULT_AGENT_ID;
  const voice = VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_VOICE;
  const topicId=(url.searchParams.get("topic_id")||"").trim();
  const requestedConversationId=(url.searchParams.get("conversation_id")||"").trim()||null;
  const token=getToken(req,url);
  const {socket,response} = Deno.upgradeWebSocket(req,{idleTimeout:0});
  let live:any = null;
  let connected = false;
  let outputBuffer = "";
  let userTurnText = "";
  let pending:any[] = [];
  let user:any=null;
  let conversationId:string|null=null;
  let resolveClosed!:() => void;
  const closed = new Promise<void>((resolve)=>{resolveClosed=resolve;});
  // @ts-ignore EdgeRuntime is provided by Supabase Edge Runtime.
  EdgeRuntime.waitUntil(closed);
  const send = (payload:unknown) => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload)); };

  const persistCurrentTurn=async()=>{
    if(!conversationId)return;
    const u=userTurnText.trim(),a=sanitizeOutput(outputBuffer);
    if(!u&&!a)return;
    try{
      await persistTurn(adminClient(),conversationId,u,a);
      send({memory:{persisted:true,agent_id:agentId,topic_id:topicId,conversation_id:conversationId}});
    }catch(error){
      send({memory:{persisted:false,agent_id:agentId,topic_id:topicId,conversation_id:conversationId,error:error instanceof Error?error.message:String(error)}});
    }
    userTurnText="";outputBuffer="";
  };


  const handleMessage = (message:any) => {
    if (!live || !connected) { pending.push(message); return; }
    if (message?.type === "close") { try {live.close();} catch {} try {socket.close(1000,"closed");} catch {} return; }
    if (message?.type === "audio" && message.data) { live.sendRealtimeInput({audio:{data:String(message.data),mimeType:message.mimeType || "audio/pcm;rate=16000"}}); return; }
    if (message?.type === "audioStreamEnd") { live.sendRealtimeInput({audioStreamEnd:true}); return; }
    if (message?.type === "video") {
      const data = typeof message.data === "string" ? message.data.trim() : "";
      const mimeType = typeof message.mimeType === "string" && message.mimeType.trim()
        ? message.mimeType.trim().toLowerCase()
        : "image/jpeg";
      if (!data) {
        send({type:"video_error",error:"VIDEO_DATA_REQUIRED"});
        return;
      }
      if (mimeType !== "image/jpeg") {
        send({type:"video_unsupported",mimeType,reason:"ONLY_IMAGE_JPEG_SUPPORTED"});
        return;
      }
      try {
        live.sendRealtimeInput({video:{data,mimeType:"image/jpeg"}});
        send({type:"video_received",mimeType:"image/jpeg"});
      } catch (error) {
        send({type:"video_unsupported",mimeType:"image/jpeg",reason:error instanceof Error?error.message:String(error)});
      }
      return;
    }
    let text = "";
    if (message?.type === "text") text = typeof message.text === "string" ? message.text : "";
    else if (typeof message?.realtimeInput?.text === "string") text = message.realtimeInput.text;
    else if (typeof message?.clientContent?.turns?.[0]?.parts?.[0]?.text === "string") text = message.clientContent.turns[0].parts[0].text;
    text = text.trim();
    if (text) { userTurnText=text; outputBuffer=""; live.sendClientContent({turns:[{role:"user",parts:[{text}]}],turnComplete:true}); }
  };

  socket.onopen = async () => {
    try {
      if(!Deno.env.get("SUPABASE_URL")||!Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"))throw new Error("SUPABASE_MEMORY_CONFIG_MISSING");
      user=await authenticate(token);
      if(!topicId)throw new Error("TOPIC_ID_REQUIRED");
      const supabase=adminClient();
      conversationId=await ensureConversation(supabase,topicId,requestedConversationId,agentId);
      const memory=await loadMemory(supabase,conversationId);
      const contextText=memory.messages.length?memory.messages.map((m:any)=>"["+m.role+"] "+m.content).join("\n"):"(尚無歷史對話)";
      const key=Deno.env.get("GEMINI_API_KEY")||Deno.env.get("GOOGLE_API_KEY");
      if(!key)throw new Error("GEMINI_API_KEY/GOOGLE_API_KEY is not configured");
      const geminiUrl="wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key="+encodeURIComponent(key);
      const geminiSocket=new WebSocket(geminiUrl);
      live={sendRealtimeInput:(payload:any)=>{if(geminiSocket.readyState===WebSocket.OPEN)geminiSocket.send(JSON.stringify({realtimeInput:payload}));},sendClientContent:(payload:any)=>{if(geminiSocket.readyState===WebSocket.OPEN)geminiSocket.send(JSON.stringify({clientContent:payload}));},close:()=>{try{geminiSocket.close();}catch{}}};
      geminiSocket.onopen=()=>{
        geminiSocket.send(JSON.stringify({
          setup:{
            model:"models/"+MODEL,
            generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:voice}}}},tools:[{functionDeclarations:[{name:"compute_sandbox",description:"把需要實際計算、深度推理、資料處理、程式執行、模型推論、視覺處理或 WebGPU 執行的工作交給 AIVAULT Compute Sandbox。只有使用者明確要求實際執行時才使用；不得假裝已執行或已完成。",parameters:{type:"OBJECT",properties:{operation:{type:"STRING",enum:["math_sum","reasoning","data_process","code_execution","inference","webgpu_compute","vision"]},title:{type:"STRING"},description:{type:"STRING"},start:{type:"NUMBER"},end:{type:"NUMBER"},elements:{type:"INTEGER"},iterations:{type:"INTEGER"},priority:{type:"STRING",enum:["LOW","NORMAL","HIGH","CRITICAL"]}},required:["operation"]}}]}],
            inputAudioTranscription:{},
            outputAudioTranscription:{},
            systemInstruction:{parts:[{text:buildLiveSystemInstruction({userId:user.id,topicId,conversationId,contextText})}]},
          }
        }));
      };
      geminiSocket.onmessage=async(event)=>{
        try{
          let raw: string;
          if(typeof event.data === "string"){
            raw=event.data;
          }else if(event.data instanceof Blob){
            raw=await event.data.text();
          }else if(event.data instanceof ArrayBuffer){
            raw=new TextDecoder().decode(new Uint8Array(event.data));
          }else if(event.data instanceof Uint8Array){
            raw=new TextDecoder().decode(event.data);
          }else{
            raw=String(event.data);
          }
          const message=JSON.parse(raw);
          if(message?.setupComplete){
            connected=true;
            send({type:"live_open",model:MODEL,voice,identity:{agent_id:agentId,user_id:user.id,topic_id:topicId,conversation_id:conversationId},memory:{enabled:true,retained_messages:memory.retained_messages,context_chars:memory.context_chars}});
            send({setupComplete:{}});
            const queued=pending;pending=[];
            for(const q of queued){try{handleMessage(q);}catch(error){send({error:{message:error instanceof Error?error.message:String(error)}});}}
            return;
          }
          if(message?.toolCall?.functionCalls){
            const functionResponses=[];
            for(const fc of message.toolCall.functionCalls){
              if(fc?.name==="compute_sandbox"){
                send({type:"compute_sandbox",tool_call_id:fc.id,result:{sandbox:true,status:"DISPATCHING",task_type:fc.args?.operation||null,message:"暗星已真正呼叫算力沙盒，正在交給 Compute Mesh。"}});
                const result=await dispatchComputeSandbox(fc.args||{});
                functionResponses.push({id:fc.id,name:fc.name ,response:{result}});
                send({type:"compute_sandbox",tool_call_id:fc.id,result});
              }
            }
            if(functionResponses.length&&geminiSocket.readyState===WebSocket.OPEN)geminiSocket.send(JSON.stringify({toolResponse:{functionResponses}}));
            return;
          }
          const content=message?.serverContent;
          if(!content)return;
          if(content?.interimInputTranscription?.text)send({serverContent:{interimInputTranscription:{text:content.interimInputTranscription.text}}});
          if(content?.inputTranscription?.text){userTurnText+=String(content.inputTranscription.text);send({serverContent:{inputTranscription:{text:content.inputTranscription.text}}});}
          if(content?.outputTranscription?.text){outputBuffer+=String(content.outputTranscription.text);send({serverContent:{outputTranscription:{text:content.outputTranscription.text}}});}
          if(Array.isArray(content?.modelTurn?.parts)){for(const part of content.modelTurn.parts){if(part?.text)send({serverContent:{modelTurn:{parts:[{text:String(part.text)}]}}});if(part?.inlineData?.data)send({serverContent:{modelTurn:{parts:[{inlineData:{data:part.inlineData.data,mimeType:part.inlineData.mimeType||"audio/pcm;rate=24000"}}]}}});}}
          if(content?.interrupted)send({serverContent:{interrupted:true}});
          if(content?.turnComplete){send({serverContent:{turnComplete:true}});void persistCurrentTurn();}
        }catch(error){send({error:{message:error instanceof Error?error.message:String(error)}});}
      };
      geminiSocket.onerror=()=>send({error:{message:"GEMINI_LIVE_WEBSOCKET_ERROR"}});
      geminiSocket.onclose=()=>{connected=false;send({type:"live_close"});};
      void 0;
    } catch(error) { send({error:{message:error instanceof Error ? error.message : String(error)}}); try {socket.close(1011,"Gemini Live connection failed");} catch {} }
  };

  socket.onmessage = (event) => {
    try {
      const message=JSON.parse(String(event.data));
      if (!live || !connected) {pending.push(message);return;}
      handleMessage(message);
    } catch(error) {send({error:{message:error instanceof Error ? error.message : String(error)}});}
  };
  socket.onerror=()=>{};
  socket.onclose=()=>{connected=false;pending=[];try {live?.close();} catch {} resolveClosed();};
  return response;
});
