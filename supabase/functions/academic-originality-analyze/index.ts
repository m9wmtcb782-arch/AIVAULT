import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "@supabase/supabase-js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

function cleanJson(text: string) {
  const t = text.trim().replace(/^\`\`\`json/i, "").replace(/^\`\`\`/i, "").replace(/\`\`\`$/i, "").trim();
  const first = t.indexOf("{");
  const last = t.lastIndexOf("}");
  if (first >= 0 && last > first) {
    try { return JSON.parse(t.slice(first, last + 1)); } catch {}
  }
  return null;
}

function authUser(req: Request) {
  const h = req.headers.get("authorization") || "";
  if (!h.startsWith("Bearer ")) return null;
  return h.slice(7);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ success:false, error:"METHOD_NOT_ALLOWED" }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const token = authUser(req);
  if (!supabaseUrl || !serviceKey || !token) return json({ success:false, error:"UNAUTHORIZED" }, 401);

  const admin = createClient(supabaseUrl, serviceKey);
  const userClient = createClient(supabaseUrl, serviceKey, {
    global: { headers: { Authorization: `Bearer ${token}` } }
  });

  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user) return json({ success:false, error:"INVALID_SESSION" }, 401);
  const userId = userData.user.id;

  try {
    const body = await req.json();
    const documentId = String(body.document_id || "");
    const versionId = String(body.version_id || "");
    if (!documentId || !versionId) return json({ success:false, error:"DOCUMENT_AND_VERSION_REQUIRED" }, 400);

    const { data: doc } = await admin.from("academic_originality_documents")
      .select("id,user_id,title,status,current_version_id,source_name")
      .eq("id", documentId).eq("user_id", userId).single();
    if (!doc) return json({ success:false, error:"DOCUMENT_NOT_FOUND" }, 404);

    const { data: version } = await admin.from("academic_originality_versions")
      .select("id,document_id,content_text,content_json,version_no")
      .eq("id", versionId).eq("document_id", documentId).single();
    if (!version) return json({ success:false, error:"VERSION_NOT_FOUND" }, 404);

    const { data: segments, error: segError } = await admin.from("academic_originality_segments")
      .select("id,segment_no,page_no,section_path,content_text")
      .eq("version_id", versionId).order("segment_no");
    if (segError) throw segError;

    await admin.from("academic_originality_documents").update({status:"analyzing"}).eq("id", documentId);

    const selected = (segments || []).slice(0, 120);
    const payload = {
      message: `你是學術論文「原創性與 AI 誤判風險診斷」分析器。你不能判定作者是否作弊，也不能提供規避 AI 偵測的方法。你的任務是指出哪些文字可能被 AI 偵測器誤判，以及具體原因，並提醒作者提供自己的研究想法、原始版本或資料作為證據。

請只回傳 JSON，不要 Markdown。
JSON 格式：
{
  "document_summary": {"overall_risk":"low|medium|high|unknown","summary":"..."},
  "segments":[
    {
      "segment_no":1,
      "risk_level":"low|medium|high|unknown",
      "risk_score":0.0,
      "title":"...",
      "explanation":"...",
      "reasons":["..."],
      "suggested_checks":["..."],
      "needs_author_evidence":true
    }
  ]
}

重要：AI 風格特徵不是 AI 使用的證明。避免把學術固定用語、法律條文、專業術語本身當成 AI 證據。若資訊不足，標示 unknown。分析文件：${doc.source_name}

段落：
${selected.map((s:any)=>`[SEGMENT ${s.segment_no}]\n${String(s.content_text).slice(0,5000)}`).join("\n\n")}`,
      requestedProvider: "gemini",
      capability: "chat",
      agent: "academic-originality-diagnostic",
      topic_id: `academic-originality:${documentId}`,
    };

    const gatewayHeaders: Record<string,string> = { "Content-Type":"application/json" };
    const internalSecret = Deno.env.get("AI_GATEWAY_INTERNAL_SECRET") || Deno.env.get("GATEWAY_INTERNAL_SECRET");
    if (internalSecret) gatewayHeaders["x-aivault-internal"] = internalSecret;

    const gateway = await fetch(`${supabaseUrl}/functions/v1/ai-gateway`, {
      method:"POST", headers:gatewayHeaders, body:JSON.stringify(payload)
    });
    const gatewayText = await gateway.text();
    if (!gateway.ok) throw new Error(`AI_GATEWAY_${gateway.status}: ${gatewayText.slice(0,500)}`);

    const gatewayJson = JSON.parse(gatewayText);
    const analysis = cleanJson(String(gatewayJson.content || gatewayJson.text || gatewayJson.message || ""));
    if (!analysis) throw new Error("ANALYSIS_JSON_INVALID");

    await admin.from("academic_originality_diagnostics").delete().eq("version_id", versionId);

    const rows = (analysis.segments || []).map((a:any) => {
      const seg = selected.find((s:any)=>s.segment_no === Number(a.segment_no));
      return {
        document_id: documentId, version_id: versionId, segment_id: seg?.id || null,
        diagnostic_type: "ai_evidence",
        severity: a.risk_level === "high" ? "high" : a.risk_level === "medium" ? "medium" : "low",
        score: Number.isFinite(Number(a.risk_score)) ? Number(a.risk_score) : null,
        title: String(a.title || "AI 誤判風險診斷"),
        explanation: String(a.explanation || ""),
        reasons: Array.isArray(a.reasons) ? a.reasons : [],
        suggested_checks: Array.isArray(a.suggested_checks) ? a.suggested_checks : [],
        provider: gatewayJson.provider || null,
        model: gatewayJson.model || null
      };
    });

    if (rows.length) {
      const { error: insertError } = await admin.from("academic_originality_diagnostics").insert(rows);
      if (insertError) throw insertError;
    }

    await admin.from("academic_originality_timeline").insert({
      document_id: documentId, version_id: versionId, event_type:"analysis_completed",
      actor_type:"system", description:"完成論文 AI 誤判風險診斷", metadata:{
        overall_risk: analysis.document_summary?.overall_risk || "unknown",
        analyzed_segments: rows.length
      }
    });

    await admin.from("academic_originality_documents").update({status:"completed"}).eq("id", documentId);

    return json({
      success:true, document_id:documentId, version_id:versionId,
      summary: analysis.document_summary || {overall_risk:"unknown",summary:""},
      analyzed_segments: rows.length,
      note:"AI writing evidence is diagnostic evidence only and is not a determination of AI authorship."
    });
  } catch (e) {
    console.error(e);
    try {
      const body = await req.clone().json();
      if (body?.document_id) await admin.from("academic_originality_documents").update({status:"error"}).eq("id", String(body.document_id));
    } catch {}
    return json({success:false,error:"ACADEMIC_ORIGINALITY_ANALYSIS_FAILED",message:e instanceof Error?e.message:String(e)},500);
  }
});