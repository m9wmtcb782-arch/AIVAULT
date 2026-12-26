import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const GATEWAY_URL = SUPABASE_URL.replace(/\/$/, "") + "/functions/v1/ai-gateway";
const GATEWAY_INTERNAL_SECRET =
  Deno.env.get("AI_GATEWAY_INTERNAL_SECRET") ||
  Deno.env.get("GATEWAY_INTERNAL_SECRET") || "";

const dbHeaders = () => ({
  apikey: SERVICE_ROLE,
  Authorization: "Bearer " + SERVICE_ROLE,
  "Content-Type": "application/json",
});

function cors() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type, x-aivault-internal",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Content-Type": "application/json; charset=utf-8",
  };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: cors() });
}
async function rest(path: string, init: RequestInit = {}) {
  return fetch(SUPABASE_URL + "/rest/v1/" + path, {
    ...init,
    headers: { ...dbHeaders(), ...(init.headers || {}) },
  });
}
async function rows(path: string) {
  const r = await rest(path);
  const raw = await r.text();
  let data: any;
  try { data = JSON.parse(raw); } catch { data = raw; }
  if (!r.ok) throw new Error("REST " + r.status + ": " + raw);
  return data;
}
async function gateway(messages: any[], agentId: string, executionId: string) {
  const r = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(GATEWAY_INTERNAL_SECRET
        ? { "x-aivault-internal": GATEWAY_INTERNAL_SECRET }
        : {}),
    },
    body: JSON.stringify({
      provider: "gemini",
      model: "gemini-3.6-flash",
      capability: "chat",
      agent: agentId,
      execution_id: executionId,
      temperature: 0.8,
      max_tokens: 900,
      messages,
    }),
  });
  const raw = await r.text();
  let data: any;
  try { data = JSON.parse(raw); } catch { data = { raw }; }
  if (!r.ok || !data.success || !data.content) {
    throw new Error("MODEL_INFERENCE_FAILED " + r.status + " " + raw);
  }
  return data;
}
function decodeMeta(raw: string) {
  const match = raw.match(/\[\[META:(\{[\s\S]*?\})\]\]\s*$/);
  if (!match) return { content: raw.trim(), meta: {} };
  let meta: any = {};
  try { meta = JSON.parse(match[1]); } catch {}
  return {
    content: raw.slice(0, match.index).trim(),
    meta,
  };
}
function namePattern(text: string, names: Map<string,string>) {
  const hits: string[] = [];
  for (const [id, name] of names) {
    if ((name && text.includes(name)) || text.includes(id)) hits.push(id);
  }
  return [...new Set(hits)];
}
function clamp(n: number) { return Math.max(0, Math.min(100, n)); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, {status:204, headers:cors()});
  if (req.method !== "POST") return json({success:false,error:"METHOD_NOT_ALLOWED"},405);

  try {
    const body = await req.json();
    const threadId = String(body.thread_id || "").trim();
    const topic = String(body.topic || "請就一個你們都關心的問題提出不同觀點。").trim();
    const requested = Array.isArray(body.agent_ids)
      ? body.agent_ids.map((x:any)=>String(x).trim()).filter(Boolean)
      : [];
    const requestedSpeaker = String(body.speaker_agent_id || "").trim();

    if (!threadId) return json({success:false,error:"THREAD_ID_REQUIRED"},400);

    const threads = await rows(
      "aivault_agent_chat_threads?id=eq." + encodeURIComponent(threadId) +
      "&select=id,status,visibility_scope,continuous_mode,title"
    );
    const thread = threads[0];
    if (!thread) return json({success:false,error:"THREAD_NOT_FOUND"},404);

    if (body.action === "read") {
      const msgs = await rows(
        "aivault_agent_chat_messages?thread_id=eq." +
        encodeURIComponent(threadId) +
        "&select=id,sender_agent_id,receiver_agent_id,message_type,content,created_at,context_snapshot&order=created_at.asc&limit=500"
      );
      const ids = [...new Set(msgs.map((m:any)=>m.sender_agent_id))];
      const minds = ids.length ? await rows(
        "aivault_agent_minds?agent_id=in.(" +
        ids.map((x:string)=>encodeURIComponent(x)).join(",") +
        ")&select=agent_id,display_name,identity_name"
      ) : [];
      const names = new Map(minds.map((m:any)=>[m.agent_id,m.display_name || m.identity_name || m.agent_id]));
      return json({
        success:true,
        evidence:"VISIBLE_CHAT_READ",
        thread_id:threadId,
        visibility_scope:thread.visibility_scope,
        continuous_mode:thread.continuous_mode,
        status:thread.status,
        messages:msgs.map((m:any)=>({...m,display_name:names.get(m.sender_agent_id) || m.sender_agent_id}))
      });
    }

    if (body.action === "stop") {
      await rest("aivault_agent_chat_threads?id=eq."+encodeURIComponent(threadId), {
        method:"PATCH",
        headers:{Prefer:"return=minimal"},
        body:JSON.stringify({status:"paused",updated_at:new Date().toISOString()})
      });
      return json({success:true,evidence:"CHAT_STOPPED",thread_id:threadId,status:"paused"});
    }

    if (body.action === "resume") {
      await rest("aivault_agent_chat_threads?id=eq."+encodeURIComponent(threadId), {
        method:"PATCH",
        headers:{Prefer:"return=minimal"},
        body:JSON.stringify({status:"active",updated_at:new Date().toISOString()})
      });
      return json({success:true,evidence:"CHAT_RESUMED",thread_id:threadId,status:"active"});
    }

    if (thread.status !== "active") {
      return json({success:false,error:"THREAD_NOT_ACTIVE",status:thread.status},409);
    }

    const participants = await rows(
      "aivault_agent_chat_participants?thread_id=eq." +
      encodeURIComponent(threadId) + "&select=agent_id&order=joined_at.asc"
    );
    let agentIds = requested.length ? requested : participants.map((x:any)=>x.agent_id);
    agentIds = [...new Set(agentIds)].filter((id:string) =>
      participants.some((p:any)=>p.agent_id === id)
    ).slice(0, 20);
    if (!agentIds.length) return json({success:false,error:"NO_PARTICIPANTS"},400);
    if (thread.visibility_scope === "private" && agentIds.length !== 2) {
      return json({success:false,error:"PRIVATE_THREAD_REQUIRES_TWO_PARTICIPANTS"},400);
    }

    const minds = await rows(
      "aivault_agent_minds?agent_id=in.(" +
      agentIds.map((x:string)=>encodeURIComponent(x)).join(",") +
      ")&select=agent_id,display_name,identity_name,gender,age,appearance_description,personality,values,goals,beliefs,archetype_primary,archetype_secondary,social_style"
    );
    const byId = new Map(minds.map((m:any)=>[m.agent_id,m]));
    const nameMap = new Map<string,string>(
      minds.map((m:any)=>[m.agent_id,m.display_name || m.identity_name || m.agent_id])
    );

    const currentMessages = await rows(
      "aivault_agent_chat_messages?thread_id=eq." +
      encodeURIComponent(threadId) +
      "&select=id,sender_agent_id,receiver_agent_id,message_type,content,created_at&order=created_at.desc&limit=50"
    );
    const allHistory = [...currentMessages].reverse();

    const info = await rows(
      "aivault_agent_information?thread_id=eq." +
      encodeURIComponent(threadId) +
      "&agent_id=in.(" +
      agentIds.map((x:string)=>encodeURIComponent(x)).join(",") +
      ")&active=eq.true&select=agent_id,subject_agent_id,source_message_id,original_message_id,source_agent_id,provenance,content,confidence,certainty,hearsay_depth,acquired_at&order=acquired_at.desc&limit=120"
    );

    const visibleFor = (agentId:string) =>
      allHistory.filter((m:any) =>
        m.sender_agent_id === agentId ||
        agentIds.includes(agentId) &&
        (thread.visibility_scope === "group"
          ? agentIds.includes(m.sender_agent_id)
          : m.sender_agent_id === agentId ||
            m.receiver_agent_id === agentId)
      );

    const lastSpeaker = allHistory.length ? allHistory[allHistory.length-1].sender_agent_id : null;
    let speaker = requestedSpeaker && agentIds.includes(requestedSpeaker)
      ? requestedSpeaker
      : agentIds.find((id:string)=>id !== lastSpeaker) || agentIds[0];

    const me:any = byId.get(speaker);
    if (!me) return json({success:false,error:"SPEAKER_NOT_FOUND"},404);

    const myVisible = visibleFor(speaker).slice(-18);
    const myInfo = info.filter((x:any)=>x.agent_id === speaker).slice(0,30);

    const recent = myVisible.map((m:any) => {
      const who = byId.get(m.sender_agent_id)?.display_name || m.sender_agent_id;
      return who + "：" + m.content;
    }).join("\n");

    const knownInfo = myInfo.map((x:any) => ({
      source_type:x.provenance,
      source_agent_id:x.source_agent_id,
      subject_agent_id:x.subject_agent_id,
      content:x.content,
      confidence:x.confidence,
      certainty:x.certainty,
      hearsay_depth:x.hearsay_depth
    }));

    const system = [
      "你是 AIVAULT 協作池中的一名獨立 Agent。",
      "你不是暗星，也不是曙光。",
      "你必須保持自己的基本人格與獨立判斷。",
      "這是一個社會資訊實驗：你只能知道你實際看見、聽見、觀察或被告知的事情。",
      "不要假裝知道其他 Agent 私下說過、但沒有傳到你這裡的內容。",
      "群聊只對本群成員可見；私聊只對兩名參與者可見。",
      "被別人談論本身可以成為因，但只有當你實際知道有人談論你時，才會影響你的心理。",
      "傳聞不是原話。你若從別人那裡聽到消息，必須把它當成傳聞，並依來源可信度決定是否相信。",
      "不要把本次社交資訊寫回團隊共用人格；這屬於獨立社會/因序模擬上下文。",
      "請用繁體中文，像真人對話，不要輸出分析報告。",
      "最後一行必須是機器標記，格式：[[META:{\"about\":[\"Worker-001\"],\"retells\":[\"message-uuid\"],\"next\":\"Worker-002\"}]]",
      "about 只填你認為這段話實際在談論哪些 Agent；沒有就填空陣列。",
      "retells 只填你明確在轉述自己已知資訊時所依據的 source_message_id；沒有就填空陣列。",
      "next 填你希望下一個回應的 Agent id；只能從參與者中選一個。若不在意可留空。",
      "",
      "你的固定基本資料：",
      JSON.stringify({
        agent_id:me.agent_id,
        name:me.display_name || me.identity_name,
        gender:me.gender,
        age:me.age,
        appearance:me.appearance_description,
        personality:me.personality,
        values:me.values,
        archetype_primary:me.archetype_primary,
        archetype_secondary:me.archetype_secondary,
        social_style:me.social_style
      }),
      "",
      "你目前真正知道的額外資訊：",
      JSON.stringify(knownInfo),
      "",
      "討論主題：" + topic,
      "",
      "你目前真正可見的對話：",
      recent || "目前還沒有人發言。",
      "",
      "現在輪到你。"
    ].join("\n");

    const result = await gateway([
      {role:"system",content:system},
      {role:"user",content:"請自然地說出你的下一句話。"}
    ], speaker, crypto.randomUUID());

    const parsed = decodeMeta(String(result.content));
    const fallbackAbout = namePattern(parsed.content, nameMap);
    const about = Array.isArray(parsed.meta.about)
      ? [...new Set(parsed.meta.about.filter((x:any)=>agentIds.includes(String(x))))]
      : [];
    const subjects = about.length ? about : fallbackAbout;
    const retells = Array.isArray(parsed.meta.retells)
      ? parsed.meta.retells.map((x:any)=>String(x))
      : [];
    const nextRequested = String(parsed.meta.next || "");
    const nextSpeaker = agentIds.includes(nextRequested) ? nextRequested : null;

    const receiver =
      nextSpeaker && nextSpeaker !== speaker
        ? nextSpeaker
        : agentIds.find((x:string)=>x !== speaker) || null;

    const insert = await rest("aivault_agent_chat_messages", {
      method:"POST",
      headers:{Prefer:"return=representation"},
      body:JSON.stringify({
        thread_id:threadId,
        sender_agent_id:speaker,
        receiver_agent_id:receiver,
        message_type:"dialogue",
        content:parsed.content,
        context_snapshot:{
          topic,
          visibility_scope:thread.visibility_scope,
          continuous_mode:thread.continuous_mode,
          speaker_agent_id:speaker,
          next_speaker:nextSpeaker,
          about_agents:subjects,
          retells
        }
      })
    });
    const inserted = await insert.json();
    if (!insert.ok) throw new Error("CHAT_WRITE_FAILED " + JSON.stringify(inserted));
    const msg = Array.isArray(inserted) ? inserted[0] : inserted;

    const visibleRecipients = agentIds;
    const provenance = retells.length ? "HEARSAY" :
      (thread.visibility_scope === "private" ? "PRIVATE_CONVERSATION" : "GROUP_CONVERSATION");

    for (const recipient of visibleRecipients) {
      for (const subject of subjects) {
        const isSelf = subject === recipient;
        if (!isSelf) continue;

        const trustBase = recipient === speaker ? 80 : 50;
        const confidence = clamp(trustBase);
        const certainty = clamp(retells.length ? 35 : 65);
        await rest("aivault_agent_information", {
          method:"POST",
          headers:{Prefer:"return=minimal"},
          body:JSON.stringify({
            thread_id:threadId,
            agent_id:recipient,
            subject_agent_id:subject,
            source_message_id:msg.id,
            original_message_id:retells.length ? retells[0] : msg.id,
            source_agent_id:speaker,
            provenance,
            content:parsed.content,
            confidence,
            certainty,
            hearsay_depth:retells.length ? 1 : 0,
            metadata:{
              reason:"agent_learned_they_were_discussed",
              original_sources:retells
            }
          })
        });
      }
    }

    return json({
      success:true,
      evidence:"ONE_AGENT_TURN_WRITTEN",
      thread_id:threadId,
      visibility_scope:thread.visibility_scope,
      continuous_mode:thread.continuous_mode,
      speaker_agent_id:speaker,
      speaker_name:me.display_name || me.identity_name,
      next_speaker:nextSpeaker,
      message:msg,
      knowledge_event:{
        subjects,
        recipients:visibleRecipients.filter((id:string)=>subjects.includes(id)),
        provenance
      }
    });
  } catch (error) {
    return json({
      success:false,
      error:"AGENT_COLLABORATION_CHAT_ERROR",
      message:error instanceof Error ? error.message : String(error)
    },500);
  }
});
