import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
// Bot 02 草稿：ai_lawyer_* 匯入 mode（未部署）。沒有 ai_lawyer_ mode 時完全不經過此模組。
import { detectIngestMode, handleAiLawyerIngest } from "./ai-lawyer-ingest-handler.mjs";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST,OPTIONS"};
const json=(x:any,s=200)=>new Response(JSON.stringify(x),{status:s,headers:{"Content-Type":"application/json",...cors}});
function sections(text:string){const lines=text.replace(/\r\n?/g,"\n").split("\n");const out:any[]=[];let buf:string[]=[];let article:string|null=null;let heading:string|null=null;let ordinal=0;const flush=()=>{const c=buf.join("\n").trim();if(c){out.push({ordinal:++ordinal,level:article?"article":"paragraph",article_number:article,heading,content:c,normalized_content:c});}buf=[]};for(const l of lines){const m=l.trim().match(/^(?:第\\s*([一二三四五六七八九十百千万0-9]+)\\s*条)/);if(m){flush();article=m[1];heading=l.trim();buf=[l];}else{buf.push(l)}}flush();return out;}
// ---- Bot 02 草稿新增：ai_lawyer_* mode 前置判斷 ----
async function aiLawyerBranch(req:Request):Promise<Response|null>{
  if(req.method!=="POST")return null;
  let body:any=null; const raw=await req.text(); (req as any).__rawBody=raw;
  try{body=raw?JSON.parse(raw):null;}catch{return null;}
  const det=detectIngestMode(body); if(det.legacy)return null;
  const serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const auth=(req.headers.get("authorization")||"").replace(/^Bearer\s+/i,"");
  const adminHeader=Deno.env.get("AI_LAWYER_INGEST_ADMIN_TOKEN")||"";
  const isServiceRole=(auth.length>0&&auth===serviceKey)||(adminHeader.length>0&&(req.headers.get("x-ai-lawyer-admin-token")||"")===adminHeader);
  const sb=createClient(Deno.env.get("SUPABASE_URL")!,serviceKey);
  const dup=(e:any)=>!!e&&(e.code==="23505");
  const db={
    async findExisting(r:any){
      const a=await sb.from("ai_lawyer_legal_records").select("record_id, content_sha256, verification_status, record_status").eq("record_id",r.record_id).maybeSingle();
      if(a.error)return {error:a.error};
      const b=await sb.from("ai_lawyer_legal_records").select("record_id, content_sha256, verification_status, record_status").eq("source_id",r.source_id).eq("jurisdiction",r.jurisdiction).eq("document_type",r.document_type).eq("citation_key",r.citation??"").eq("version_label",r.version_label).neq("record_status","QUARANTINED").limit(1);
      if(b.error)return {error:b.error};
      return {byId:a.data??null, byVersion:(b.data&&b.data[0])||null};
    },
    async findQuarantinedSameHash(r:any){
      const q=await sb.from("ai_lawyer_legal_records").select("record_id").eq("source_id",r.source_id).eq("jurisdiction",r.jurisdiction).eq("document_type",r.document_type).eq("citation_key",r.citation??"").eq("version_label",r.version_label).eq("record_status","QUARANTINED").eq("content_sha256",r.content_sha256).limit(1);
      if(q.error)throw q.error; return !!(q.data&&q.data.length);
    },
    async insertRecord(row:any){const {error}=await sb.from("ai_lawyer_legal_records").insert(row);return {error};},
    async insertConflict(row:any){const {error}=await sb.from("ai_lawyer_version_conflicts").insert(row);return {error};},
    async insertJudgment(row:any){const {error}=await sb.from("ai_lawyer_judgments").insert(row);return {error,duplicate:dup(error)};},
    async insertNews(row:any){
      const src=await sb.from("ai_lawyer_data_sources").select("id").eq("source_key",row.source_key??"").maybeSingle();
      const {error}=await sb.from("ai_lawyer_news_items").insert({...row, ...(src.data?.id?{data_source_id:src.data.id}:{})});
      return {error,duplicate:dup(error)};
    },
    async createBatch(row:any){
      const src=await sb.from("ai_lawyer_data_sources").select("id").eq("source_key",row.source_key??"").maybeSingle();
      if(src.error)return {error:src.error};
      if(!src.data)return {error:{message:"SOURCE_KEY_NOT_FOUND"}};
      const {source_key,...rest}=row;
      const ins=await sb.from("ai_lawyer_import_batches").insert({...rest,data_source_id:src.data.id,started_at:new Date().toISOString()}).select("id").single();
      return {id:ins.data?.id,error:ins.error};
    },
    async finishBatch(id:string,patch:any){const {error}=await sb.from("ai_lawyer_import_batches").update(patch).eq("id",id);return {error};},
    async logFailure(row:any){const {error}=await sb.from("ai_lawyer_import_failures").insert(row);return {error};},
  };
  const out=await handleAiLawyerIngest({body,isServiceRole},{db});
  return json(out.body,out.status);
}
// ---- 以上為 Bot 02 草稿新增 ----
Deno.serve(async req=>{if(req.method==="OPTIONS")return new Response("ok",{headers:cors});const aiLawyer=await aiLawyerBranch(req);if(aiLawyer)return aiLawyer;try{const sb=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);const body=("__rawBody" in (req as any))?JSON.parse((req as any).__rawBody||"null"):await req.json();const title=body.title||"中华人民共和国宪法";const edition=body.edition||"2018年修正本";const content=String(body.content||"").trim();const fileName=body.file_name||null;if(!content)return json({ok:false,error:"content_required"},400);const {data:src,error:se}=await sb.from("dark_star_legal_sources").select("id").eq("title",title).eq("edition",edition).maybeSingle();if(se)throw se;let sourceId=src?.id;if(!sourceId){const r=await sb.from("dark_star_legal_sources").insert({title,edition,source_type:"user_owned_book",content_type:body.content_type||"text/plain",raw_text:content,word_count:content.length,ingestion_status:"processing"}).select("id").single();if(r.error)throw r.error;sourceId=r.data.id;}else{const r=await sb.from("dark_star_legal_sources").update({raw_text:content,content_type:body.content_type||"text/plain",word_count:content.length,ingestion_status:"processing",updated_at:new Date().toISOString()}).eq("id",sourceId);if(r.error)throw r.error;await sb.from("dark_star_legal_sections").delete().eq("source_id",sourceId);}const parts=sections(content);const rows=parts.map(x=>({...x,source_id:sourceId}));if(rows.length){const r=await sb.from("dark_star_legal_sections").insert(rows);if(r.error)throw r.error;}await sb.from("dark_star_legal_uploads").insert({source_id:sourceId,file_name:fileName,content_type:body.content_type||"text/plain",content,char_count:content.length,status:"processed"});await sb.from("dark_star_legal_sources").update({ingestion_status:"ready",updated_at:new Date().toISOString()}).eq("id",sourceId);return json({ok:true,source_id:sourceId,sections:rows.length,characters:content.length});}catch(e){return json({ok:false,error:String(e)},500)}});