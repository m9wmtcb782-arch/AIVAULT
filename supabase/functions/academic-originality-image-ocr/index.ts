import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST,OPTIONS","Content-Type":"application/json;charset=utf-8"};
const out=(x:any,s=200)=>new Response(JSON.stringify(x),{status:s,headers:cors});
const token=(r:Request)=>{const h=r.headers.get("authorization")||"";return h.startsWith("Bearer ")?h.slice(7):null;};

async function gateway(url:string,key:string,payload:any){
 const r=await fetch(url+"/functions/v1/ai-gateway",{method:"POST",headers:{"Content-Type":"application/json","x-aivault-internal":key},body:JSON.stringify(payload)});
 const tx=await r.text(); let j:any; try{j=JSON.parse(tx)}catch{j={raw:tx}};
 if(!r.ok||!j?.success) throw new Error(j?.message||j?.error||`AI_GATEWAY_HTTP_${r.status}`);
 return j;
}

Deno.serve(async req=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return out({success:false,error:"METHOD_NOT_ALLOWED"},405);
 const tok=token(req),url=Deno.env.get("SUPABASE_URL")||"",key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"";
 if(!tok||!url||!key)return out({success:false,error:"UNAUTHORIZED"},401);
 const admin=createClient(url,key),auth=createClient(url,key,{global:{headers:{Authorization:`Bearer ${tok}`}}});
 const {data:u}=await auth.auth.getUser(tok);if(!u.user)return out({success:false,error:"INVALID_SESSION"},401);
 try{
  const b=await req.json(),documentId=String(b.document_id||""),storagePath=String(b.storage_path||"");
  if(!documentId||!storagePath)return out({success:false,error:"DOCUMENT_ID_AND_STORAGE_PATH_REQUIRED"},400);
  const {data:doc}=await admin.from("academic_originality_documents").select("id,user_id,source_mime_type,source_name,current_version_id").eq("id",documentId).eq("user_id",u.user.id).single();
  if(!doc)return out({success:false,error:"DOCUMENT_NOT_FOUND"},404);
  const mime=String(doc.source_mime_type||"").toLowerCase();
  if(!["image/jpeg","image/jpg","image/png"].includes(mime)&&!/.(jpe?g|png)$/i.test(doc.source_name||""))return out({success:false,error:"NOT_SUPPORTED_IMAGE"},400);
  const {data:file,error:fe}=await admin.storage.from("academic-originality").download(storagePath);if(fe||!file)throw fe||new Error("STORAGE_DOWNLOAD_FAILED");
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(bytes.byteLength>5*1024*1024)return out({success:false,error:"IMAGE_TOO_LARGE",message:"Image exceeds 5MB Edge processing limit."},413);
  let binary=""; const chunk=0x8000; for(let i=0;i<bytes.length;i+=chunk) binary+=String.fromCharCode(...bytes.subarray(i,Math.min(i+chunk,bytes.length)));
  const data=btoa(binary);
  const actualMime=mime==="image/jpg"?"image/jpeg":mime||"image/png";
  const prompt=`你是學術文件 OCR 引擎。請只做忠實文字擷取，不要判斷作者是否使用 AI，不要改寫原文，不要補寫看不清楚的內容。保留段落、標題、表格的大致結構。無法辨識處使用 [OCR_UNCLEAR]。輸出 JSON：{"text":"完整擷取文字","blocks":[{"text":"區塊文字","type":"paragraph|heading|table|other"}],"confidence_note":"辨識品質說明"}。這是學術論文頁面，中文、英文、數字、公式與引用都可能存在。`;
  const g=await gateway(url,key,{message:prompt,capability:"vision",provider:"gemini",media:[{mime:actualMime,data,kind:"image"}],temperature:0,max_tokens:12000,agent:"academic-originality-ocr"});
  let parsed:any; const raw=String(g.content||"");
  try{parsed=JSON.parse(raw.replace(/^\s*\`\`\`json\s*/,"").replace(/\s*\`\`\`\s*$/,""))}catch{parsed={text:raw,blocks:[],confidence_note:"模型未回傳標準 JSON，已保留原始辨識結果。"}}
  const text=String(parsed.text||"").trim();
  const {data:old}=await admin.from("academic_originality_pages").select("id").eq("document_id",documentId).eq("version_id",doc.current_version_id).order("page_no",{ascending:false}).limit(1).maybeSingle();
  const pageNo=old?((await admin.from("academic_originality_pages").select("page_no").eq("id",old.id).single()).data?.page_no||0)+1:1;
  const {data:p,error:pe}=await admin.from("academic_originality_pages").insert({document_id:documentId,version_id:doc.current_version_id,page_no:pageNo,page_type:"image",title:`圖片第 ${pageNo} 頁`,text_content:text,html_content:text.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/\n/g,"<br>"),metadata:{ocr:"ai-gateway-vision",provider:g.provider,model:g.model,confidence_note:parsed.confidence_note||null,blocks:parsed.blocks||[],source_mime:actualMime}}).select().single();
  if(pe)throw pe;
  await admin.from("academic_originality_segments").delete().eq("document_id",documentId).eq("version_id",doc.current_version_id);
  const segs:any[]=[]; let off=0,no=0;
  for(const c of text.split(/\n\s*\n|(?<=。|！|？|；|\.)\s+/u).map((x:string)=>x.trim()).filter(Boolean)){segs.push({document_id:documentId,version_id:doc.current_version_id,segment_no:no++,page_no:pageNo,start_offset:off,end_offset:off+c.length,content_text:c,risk_level:"unassessed",evidence_status:"missing"});off+=c.length+2;}
  if(segs.length){const {error}=await admin.from("academic_originality_segments").insert(segs);if(error)throw error;}
  await admin.from("academic_originality_documents").update({page_count:Math.max(1,pageNo),word_count:text.trim()?text.trim().split(/\s+/u).length:0,char_count:text.length,status:"ready",updated_at:new Date().toISOString()}).eq("id",documentId).eq("user_id",u.user.id);
  await admin.from("academic_originality_timeline").insert({document_id:documentId,version_id:doc.current_version_id,event_type:"image_ocr_completed",actor_type:"system",description:`圖片 OCR 完成：第 ${pageNo} 頁`,metadata:{page_no:pageNo,provider:g.provider,model:g.model,bytes:bytes.byteLength}});
  return out({success:true,document_id:documentId,version_id:doc.current_version_id,page_no:pageNo,text,blocks:parsed.blocks||[],provider:g.provider,model:g.model});
 }catch(e){console.error(e);return out({success:false,error:"IMAGE_OCR_FAILED",message:e instanceof Error?e.message:String(e)},500);}
});