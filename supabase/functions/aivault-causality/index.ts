import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const db = createClient(SUPABASE_URL, SERVICE_KEY);
const GATEWAY_URL = `${SUPABASE_URL}/functions/v1/ai-gateway`;
const VERSION = "aivault-causality-v1.0.0";

const H = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-aivault-session",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: H });

const now = () => new Date().toISOString();
const textChars = (s: string) => [...s].length;

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map(x => x.toString(16).padStart(2, "0")).join("");
}

function token() {
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return Array.from(a).map(x => x.toString(16).padStart(2, "0")).join("");
}

function cleanJson(raw: string) {
  let s = raw.trim();
  const fence = s.match(/\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`/i);
  if (fence) s = fence[1].trim();
  const start = Math.min(...[s.indexOf("{"), s.indexOf("[")].filter(x => x >= 0));
  if (Number.isFinite(start) && start >= 0) s = s.slice(start);
  const endObj = Math.max(s.lastIndexOf("}"), s.lastIndexOf("]"));
  if (endObj >= 0) s = s.slice(0, endObj + 1);
  return JSON.parse(s);
}

async function callAI(system: string, user: string, topicId: string) {
  const r = await fetch(GATEWAY_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      provider: "gemini",
      capability: "chat",
      agent_id: "causality",
      topic_id: topicId,
      temperature: 0.2,
      max_tokens: 4096,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ],
      metadata: { product: "AIVAULT", module: "因序", version: VERSION }
    })
  });
  const raw = await r.text();
  let data: any;
  try { data = JSON.parse(raw); } catch { data = { success: false, error: raw }; }
  if (!r.ok || !data?.success) {
    throw new Error(String(data?.message || data?.error || `AI_GATEWAY_HTTP_${r.status}`));
  }
  return String(data.content || data.text || data.message || "");
}

async function getSession(req: Request, body: any) {
  const t = String(body.session_token || req.headers.get("x-aivault-session") || "").trim();
  if (!t) return null;
  const h = await sha256(t);
  const { data, error } = await db.from("aivault_causality_sessions").select("*").eq("session_token_hash", h).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

async function createStory(b: any) {
  const title = String(b.title || "未命名故事").trim();
  const content = b.content == null ? null : String(b.content);
  if (!title) return json({ ok: false, error: "TITLE_REQUIRED" }, 400);
  if (content && textChars(content) > 1000000) return json({ ok: false, error: "CONTENT_TOO_LARGE" }, 413);

  const { data: story, error } = await db.from("aivault_causality_stories").insert({
    title,
    source_type: String(b.source_type || "original"),
    source_ebook_id: b.source_ebook_id || null,
    source_metadata: b.source_metadata || {},
    original_content: content,
    world_rules: b.world_rules || {},
    extraction_status: "not_requested",
    status: "draft"
  }).select("*").single();
  if (error) return json({ ok: false, error: error.message }, 500);

  const { data: wl, error: we } = await db.from("aivault_causality_worldlines").insert({
    story_id: story.id, name: "原著世界線", kind: "original", state: { source: "original" }
  }).select("*").single();
  if (we) return json({ ok: false, error: we.message }, 500);

  const { data: s, error: se } = await db.from("aivault_causality_sessions").insert({
    story_id: story.id, worldline_id: wl.id, session_token_hash: await sha256(token())
  }).select("*").single();

  // Replace the unusable hash with a real client token.
  const clientToken = token();
  if (s && !se) {
    await db.from("aivault_causality_sessions").update({ session_token_hash: await sha256(clientToken) }).eq("id", s.id);
  }
  if (se) return json({ ok: false, error: se.message }, 500);

  return json({
    ok: true, version: VERSION,
    story, worldline: wl,
    session: { id: s.id, session_token: clientToken, current_chapter: 1, current_event_sequence: 0 }
  });
}

async function importEbook(b: any) {
  const id = String(b.ebook_id || "");
  if (!id) return json({ ok: false, error: "EBOOK_ID_REQUIRED" }, 400);

  const { data: ebook, error: ee } = await db.from("dark_star_ebooks").select("*").eq("id", id).maybeSingle();
  if (ee) return json({ ok: false, error: ee.message }, 500);
  if (!ebook) return json({ ok: false, error: "EBOOK_NOT_FOUND" }, 404);

  const { data: pages, error: pe } = await db.from("dark_star_ebook_pages")
    .select("page_number,title,chapter,section,content")
    .eq("ebook_id", id).order("page_number").limit(10000);
  if (pe) return json({ ok: false, error: pe.message }, 500);
  if (!pages?.length) return json({ ok: false, error: "EBOOK_HAS_NO_TEXT_PAGES" }, 422);

  const { data: toc } = await db.from("dark_star_ebook_toc")
    .select("ordinal,level,title,page_number,article_number")
    .eq("ebook_id", id).order("page_number").order("ordinal");

  const content = pages.map((p: any) => p.content || "").join("\n\n");
  if (textChars(content) > 1000000) return json({ ok: false, error: "EBOOK_TEXT_TOO_LARGE", characters: textChars(content) }, 413);

  const created = await createStory({
    title: ebook.title,
    source_type: "ebook",
    source_ebook_id: id,
    source_metadata: { author: ebook.author, language: ebook.language, total_pages: ebook.total_pages, toc_count: toc?.length || 0 },
    content,
    world_rules: { source: "ebook", original_ending_preserved: true }
  });

  const payload = await created.json();
  if (!payload?.ok) return json(payload, created.status);

  const storyId = payload.story.id;
  const chapters = (toc || []).filter((x: any) => ["part","chapter","section"].includes(String(x.level)));
  const rows: any[] = [];
  for (let i = 0; i < chapters.length; i++) {
    const c = chapters[i];
    const start = Number(c.page_number) || 1;
    const end = i + 1 < chapters.length ? Math.max(start, Number(chapters[i+1].page_number) - 1) : Number(ebook.total_pages) || start;
    const body = (pages || []).filter((p: any) => Number(p.page_number) >= start && Number(p.page_number) <= end).map((p: any) => p.content || "").join("\n\n");
    rows.push({ story_id: storyId, ordinal: i + 1, title: c.title, source_page_start: start, source_page_end: end, content: body, metadata: { level: c.level, source_ordinal: c.ordinal } });
  }
  if (!rows.length) rows.push({ story_id: storyId, ordinal: 1, title: ebook.title, source_page_start: 1, source_page_end: Number(ebook.total_pages) || 1, content, metadata: { fallback: true } });
  for (let i = 0; i < rows.length; i += 50) {
    const { error } = await db.from("aivault_causality_chapters").insert(rows.slice(i, i + 50));
    if (error) return json({ ok: false, error: error.message, story_id: storyId }, 500);
  }

  await db.from("aivault_causality_stories").update({
    extraction_status: "pending",
    extraction_summary: { imported_pages: pages.length, chapters: rows.length, characters: textChars(content), source_ebook_id: id },
    updated_at: now()
  }).eq("id", storyId);

  return json({ ok: true, version: VERSION, story: payload.story, worldline: payload.worldline, session: payload.session, import: { pages: pages.length, chapters: rows.length, characters: textChars(content) } });
}

async function extractStory(b: any) {
  const storyId = String(b.story_id || "");
  if (!storyId) return json({ ok: false, error: "STORY_ID_REQUIRED" }, 400);
  const { data: story } = await db.from("aivault_causality_stories").select("*").eq("id", storyId).maybeSingle();
  if (!story) return json({ ok: false, error: "STORY_NOT_FOUND" }, 404);

  await db.from("aivault_causality_stories").update({ extraction_status: "processing", updated_at: now() }).eq("id", storyId);
  const { data: chapters, error: ce } = await db.from("aivault_causality_chapters").select("*").eq("story_id", storyId).order("ordinal");
  if (ce) return json({ ok: false, error: ce.message }, 500);
  if (!chapters?.length) return json({ ok: false, error: "NO_CHAPTERS" }, 422);

  const topic = `causality-${storyId}`;
  const all: any[] = [];
  const maxPerChapter = Math.min(16000, Math.max(4000, Number(b.max_chars_per_chapter) || 12000));

  for (const ch of chapters.slice(0, 80)) {
    const source = String(ch.content || "").slice(0, maxPerChapter);
    const prompt = `你是 AIVAULT「因序」的故事結構提取器。請只分析提供的小說原文，不改寫原文，不創作不存在的事實。輸出嚴格 JSON：
{
 "chapter_summary": "一句話",
 "characters": [{"name":"","role":"","traits":[]}],
 "locations": [{"name":"","description":""}],
 "events": [{"order":1,"event":"","actors":[],"cause":"","effect":"","is_fixed":false}],
 "causal_constraints": ["..."],
 "ending_facts": ["..."],
 "open_threads": ["..."]
}
原文章節：${ch.ordinal} / ${ch.title || ""}
${source}`;
    try {
      const raw = await callAI(
        "你是嚴格的小說結構解析器。只能根據輸入文本提取，禁止補寫。",
        prompt,
        topic
      );
      const parsed = cleanJson(raw);
      all.push({ chapter_ordinal: ch.ordinal, title: ch.title, extraction: parsed });
    } catch (e) {
      all.push({ chapter_ordinal: ch.ordinal, title: ch.title, extraction_error: String(e) });
    }
  }

  const summary = {
    chapters_processed: all.length,
    successful: all.filter(x => !x.extraction_error).length,
    failed: all.filter(x => x.extraction_error).length,
    extracted: all
  };
  const status = summary.successful > 0 ? "completed" : "failed";
  await db.from("aivault_causality_stories").update({
    extraction_status: status,
    extraction_summary: summary,
    world_rules: { ...(story.world_rules || {}), extracted_from_original: true },
    status: "ready",
    updated_at: now()
  }).eq("id", storyId);

  return json({ ok: true, version: VERSION, story_id: storyId, extraction: summary });
}

async function startSession(b: any) {
  const storyId = String(b.story_id || "");
  const { data: story } = await db.from("aivault_causality_stories").select("*").eq("id", storyId).maybeSingle();
  if (!story) return json({ ok: false, error: "STORY_NOT_FOUND" }, 404);
  const { data: wl } = await db.from("aivault_causality_worldlines").select("*").eq("story_id", storyId).eq("kind","original").order("created_at").limit(1).maybeSingle();
  if (!wl) return json({ ok: false, error: "ORIGINAL_WORLDLINE_NOT_FOUND" }, 500);
  const clientToken = token();
  const { data: s, error } = await db.from("aivault_causality_sessions").insert({
    story_id: storyId, worldline_id: wl.id, session_token_hash: await sha256(clientToken)
  }).select("id,story_id,worldline_id,current_chapter,current_event_sequence,state").single();
  if (error) return json({ ok: false, error: error.message }, 500);
  return json({ ok: true, version: VERSION, session: { ...s, session_token: clientToken } });
}

async function intervene(b: any) {
  const session = await getSession(new Request("https://local"), b);
  if (!session) return json({ ok: false, error: "INVALID_SESSION" }, 401);
  const input = String(b.user_input || "").trim();
  if (!input) return json({ ok: false, error: "USER_INPUT_REQUIRED" }, 400);
  if (textChars(input) > 4000) return json({ ok: false, error: "USER_INPUT_TOO_LARGE" }, 413);

  const { data: story } = await db.from("aivault_causality_stories").select("*").eq("id", session.story_id).maybeSingle();
  const { data: wl } = await db.from("aivault_causality_worldlines").select("*").eq("id", session.worldline_id).maybeSingle();
  if (!story || !wl) return json({ ok: false, error: "SESSION_STATE_NOT_FOUND" }, 404);

  const seq = Number(session.current_event_sequence || 0) + 1;
  const { data: prior } = await db.from("aivault_causality_events").select("event_text,causal_delta,event_type").eq("worldline_id", wl.id).order("sequence_no",{ascending:false}).limit(12);
  const context = (prior || []).reverse().map((x:any) => `[${x.event_type}] ${x.event_text}`).join("\n");

  const system = `你是 AIVAULT「因序」因果引擎。原著世界線不可被抹除。使用者的語音/文字介入是一個新的因果事件。你只能在已知世界觀、角色、前置事件下產生合理後果。不要聲稱改寫了原著；要建立目前世界線的後續。若原著已存在結局，只有在使用者介入足以造成分歧時才允許產生新結局。輸出 JSON：
{
 "accepted": true,
 "action_summary": "",
 "next_scene": "",
 "causal_changes": [{"fact":"","type":"added|changed|blocked","reason":""}],
 "world_state": {},
 "ending": {"status":"open|new_ending|original_ending","text":""}
}`;
  const user = `故事：${story.title}
目前世界線：${wl.name}
目前章節：${session.current_chapter}
既有事件：
${context || "尚無"}

使用者介入：
${input}`;

  try {
    const raw = await callAI(system, user, `causality-session-${session.id}`);
    const result = cleanJson(raw);
    const eventText = String(result.next_scene || result.action_summary || input);
    const { data: ev, error: ee } = await db.from("aivault_causality_events").insert({
      worldline_id: wl.id, chapter_ordinal: session.current_chapter, sequence_no: seq,
      event_type: "user_intervention", actor: "user", user_input: input,
      event_text: eventText, causal_delta: result.causal_changes || {}, source_reference: { ai: "ai-gateway", provider: "gemini" }
    }).select("*").single();
    if (ee) return json({ ok: false, error: ee.message }, 500);

    const newState = { ...(session.state || {}), ...(result.world_state || {}), last_intervention: input };
    await db.from("aivault_causality_sessions").update({
      state: newState, last_user_input: input, current_event_sequence: seq, updated_at: now()
    }).eq("id", session.id);

    await db.from("aivault_causality_worldlines").update({
      state: newState, ending_status: String(result?.ending?.status || "open"), updated_at: now()
    }).eq("id", wl.id);

    return json({ ok: true, version: VERSION, event: ev, result, worldline_id: wl.id });
  } catch (e) {
    return json({ ok: false, error: "CAUSALITY_AI_FAILED", message: String(e) }, 502);
  }
}

async function advance(b: any) {
  const session = await getSession(new Request("https://local"), b);
  if (!session) return json({ ok: false, error: "INVALID_SESSION" }, 401);
  const { data: story } = await db.from("aivault_causality_stories").select("*").eq("id", session.story_id).maybeSingle();
  const { data: ch } = await db.from("aivault_causality_chapters").select("*").eq("story_id", session.story_id).eq("ordinal", session.current_chapter).maybeSingle();
  if (!story || !ch) return json({ ok: false, error: "CHAPTER_NOT_FOUND" }, 404);

  const start = Number(b.from_char || 0);
  const size = Math.min(12000, Math.max(1000, Number(b.max_chars) || 7000));
  const scene = String(ch.content || "").slice(start, start + size);

  const nextChapter = session.current_chapter + 1;
  await db.from("aivault_causality_sessions").update({ current_chapter: nextChapter, updated_at: now() }).eq("id", session.id);

  return json({
    ok: true, version: VERSION,
    mode: "source_playback",
    story_id: story.id,
    worldline_id: session.worldline_id,
    chapter: { ordinal: ch.ordinal, title: ch.title, content: scene, source: "original" },
    next_chapter: nextChapter
  });
}

async function inspect(b: any) {
  const id = String(b.story_id || "");
  const { data: story } = await db.from("aivault_causality_stories").select("*").eq("id", id).maybeSingle();
  if (!story) return json({ ok: false, error: "STORY_NOT_FOUND" }, 404);
  const { data: chapters } = await db.from("aivault_causality_chapters").select("id,ordinal,title,source_page_start,source_page_end,metadata").eq("story_id", id).order("ordinal");
  const { data: worldlines } = await db.from("aivault_causality_worldlines").select("id,parent_worldline_id,name,kind,divergence_chapter,ending_status,state,created_at").eq("story_id", id).order("created_at");
  return json({ ok: true, version: VERSION, story, chapters: chapters || [], worldlines: worldlines || [] });
}

Deno.serve(async (req) => {
  try {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: H });
    if (req.method === "GET") return json({ ok: true, service: "AIVAULT 因序 Causality", version: VERSION, status: "online", endpoints: ["create_story","import_ebook","extract","start_session","advance","intervene","inspect"] });
    if (req.method !== "POST") return json({ ok: false, error: "POST_REQUIRED" }, 405);
    const b = await req.json();
    switch (String(b.action || "")) {
      case "create_story": return createStory(b);
      case "import_ebook": return importEbook(b);
      case "extract": return extractStory(b);
      case "start_session": return startSession(b);
      case "advance": return advance(b);
      case "intervene": return intervene(b);
      case "inspect": return inspect(b);
      default: return json({ ok: false, error: "UNKNOWN_ACTION", version: VERSION }, 400);
    }
  } catch (e) {
    return json({ ok: false, error: "INTERNAL_ERROR", message: String(e), version: VERSION }, 500);
  }
});