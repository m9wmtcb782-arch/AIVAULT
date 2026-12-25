// ?feature=floor：協作池「1000 人工作區」— 10 區 × 100 人的真實工作循環、審核佇列、複製提案。
// 只產生內部成果；核准僅標記「已核准」，不對外發送、發文、花錢。
import { llm } from "./yinxu.ts";
import { ordersFor, orderBlock, logOrders } from "./orders.ts";
import { webSearch } from "./web-search.ts";
const H = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Content-Type": "application/json" };
const out = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: H });
import { quotaSleeping, quotaHit } from "./city.ts";
import { isSimple, smallJson, isNovelWriter, mayUseSmall, poolConfig, searchSummary } from "./smallmodel.ts";
import { dispatchDrafts } from "./botposts.ts";
import { dispatchReviews, listComments, humanComment } from "./novelreviews.ts";
const webResults = async (q: string) => ((await (await webSearch(new Request("http://local", { method: "POST", body: JSON.stringify({ q, n: 6 }) }))).json()).results || []);
let CUR_AGENT: string | null = null, CUR_NOVEL = false; // t280：目前執行中的池代理（小模型路由用；暗星不經過 floor）
const URL0 = Deno.env.get("SUPABASE_URL") || "", SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SRH = { apikey: SR, Authorization: "Bearer " + SR, "Content-Type": "application/json" };
async function rest(path: string, init: RequestInit = {}) {
  const r = await fetch(URL0 + "/rest/v1/" + path, { ...init, headers: { ...SRH, Prefer: "return=representation", ...(init.headers || {}) } });
  const t = await r.text(); if (!r.ok) throw new Error("DB " + r.status + " " + t.slice(0, 200)); return t ? JSON.parse(t) : null;
}

/* 協作池小說格式規則：提示模型正確分段，並在儲存前修復錯誤換行標記。 */
const NOVEL_FORMAT_RULES = "\n【小說排版與字幕規則】一律使用繁體中文。正文必須依語意分段，場景轉換另起段，人物對話另起段；段落之間使用真正換行，不可把 /n、/n/n、\\n 等符號當作正文輸出。JSON 的 result 欄位必須是乾淨的小說正文，不要包含 Markdown 程式碼圍欄或換行說明。保留標點、人物原話與劇情，不可為了排版刪減內容。";
function normalizeNovelText(value: unknown): string {
  return String(value ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/(?:\\n|\/n){2,}/gi, "\n\n")
    .replace(/(?:\\n|\/n)/gi, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const REPO_RAW = "https://raw.githubusercontent.com/m9wmtcb782-arch/AIVAULT/main/";
export const SPAWN_CAP = 100; // 經擁有者核准的子代理總上限（預設名冊維持 1000）
type Z = { key: string; label: string; media?: string; tasks: { t: string; ctx?: string }[] };
export const ZONES: Z[] = [
  { key: "code", label: "💻 程式開發", tasks: [
    { t: "審查這支前端載入器的程式碼：找出錯誤處理、快取與相容性（iPhone Safari）問題，給出具體修改建議與修改後程式片段。", ctx: "aivault-private-loader.js" },
    { t: "審查這支 Edge Function 的程式碼品質：錯誤處理、輸入驗證、可維護性，列出前 5 個最值得改的地方與修改範例。", ctx: "supabase/functions/dark-star-ebook-ingest/agents.ts" },
    { t: "為 AIVAULT 協作池寫一份可直接執行的端到端測試清單（mock 優先），涵蓋登入、私有頁載入、代理指揮台。" }] },
  { key: "research", label: "🔎 研究・網搜", tasks: [
    { t: "研究摘要：2026 年開源自主 AI 代理框架（如 OpenClaw 類）的架構重點、記憶與工具使用方式，整理成給擁有者的 1 頁簡報，並標明哪些需上網查證。" },
    { t: "整理「免費或低成本的 AI 媒體生成 API（影像、影片、語音、音樂、3D）」比較表：功能、計價方式、限制與待查證事項。" }] },
  { key: "law", label: "⚖️ 法律", tasks: [
    { t: "為 AIVAULT（台灣個人經營的 AI 網站，有會員註冊與 AI 生成內容）草擬隱私權政策初稿，依個資法列出必要條款，並標註需律師確認處。" },
    { t: "分析 AI 代理自動發布廣告、新聞稿、接案時在台灣可能涉及的法律風險（公平交易法、消保法、著作權、個資），給出合規檢查清單。" }] },
  { key: "medicine", label: "🩺 醫學", tasks: [
    { t: "撰寫一篇給一般讀者的衛教文章初稿：長時間使用手機與電腦的眼睛保健，附參考指引來源類型與「不取代就醫」聲明。" },
    { t: "設計 AIVAULT 醫學類 AI 回答的安全準則：哪些問題必須提醒就醫、如何標註不確定性，寫成可放進系統提示的規則。" }] },
  { key: "image", label: "🎨 圖像", media: "圖像", tasks: [
    { t: "為「因序小說」設計宣傳海報：構圖、配色、字體方向，並寫出 3 組可直接貼進圖像生成模型的英文提示詞。" },
    { t: "為暗星與曙光設計一套 6 張表情貼圖的角色設定與生成提示詞（開心、生氣、思考、驚訝、害羞、勝利）。" }] },
  { key: "video", label: "🎬 影片", media: "影片", tasks: [
    { t: "寫一支 30 秒 AIVAULT 介紹短影音腳本：分鏡表（鏡號、畫面、旁白、字幕、秒數）與影片生成提示詞。" },
    { t: "為《帶上她的眼睛》改編 45 秒預告片：分鏡、配樂情緒、字幕文案與每鏡的生成提示詞。" }] },
  { key: "voice", label: "🎙️ 語音・音樂", media: "語音／音樂", tasks: [
    { t: "為因序小說寫一首主題曲：歌詞（主歌、副歌）、曲風、BPM、和弦進行與給音樂生成模型的提示詞。" },
    { t: "寫一段 60 秒 AIVAULT 品牌廣播配音稿，標註語氣、停頓與重音，並給語音生成參數建議。" }] },
  { key: "d3", label: "🧊 3D", media: "3D", tasks: [
    { t: "為 AIVAULT 協作池設計一個 3D 吉祥物：外觀規格、低多邊形面數預算、材質、骨架與給 3D 生成模型的提示詞。" },
    { t: "規劃用 Three.js 在網頁上呈現 1000 個代理的 3D 辦公室：場景結構、效能策略（instancing）與程式骨架。" }] },
  { key: "market", label: "📣 行銷・新聞稿", tasks: [
    { t: "撰寫 AIVAULT「1000 AI 代理協作池」上線新聞稿初稿（標題、導言、內文、引言、聯絡資訊留白），僅供擁有者審核，不發布。" },
    { t: "規劃 AIVAULT 第一個月的社群行銷內容日曆：每週主題、10 則貼文文案與主題標籤，僅供審核。" }] },
  { key: "guard", label: "💂 衛士・網站", tasks: [
    { t: "資安檢查：審查這份 GitHub Actions 工作流程的權限、密鑰使用與注入風險，列出風險等級與修正方式。", ctx: ".github/workflows/publish-private-pages.yml" },
    { t: "資安檢查：審查註冊審核 Edge Function 的授權邏輯，找出可能的繞過或提權風險並給修正建議。", ctx: "supabase/functions/dark-star-ebook-ingest/signup-approval.ts" },
    { t: "網站維護：審查登入頁的程式，找出可用性、無障礙與安全（XSS、開放重導）問題並給修改建議。", ctx: "aivault-login.html" }] },
];
const envs = (b: string) => [b, ...Array.from({ length: 9 }, (_, i) => b + "_" + (i + 1))].map((n) => Deno.env.get(n) || "").filter((v, i, a) => v && a.indexOf(v) === i);
// 真實模型呼叫：回傳 JSON、模型名稱與 token 用量（Groq 免費層 gpt-oss-120b；失敗才退回共用 llm，該情況用量記為 null）
// tb1：deadline（epoch ms，可省略）＝ cycle 時間預算；只有 cycle 傳入，其他呼叫者行為不變。
export async function callModel(system0: string, user: string, maxTokens = 4000, deadline = 0): Promise<{ v: any; model: string; usage: any }> {
  const os = await ordersFor(system0).catch(() => []); const system = system0 + orderBlock(os); // so1：長期命令
  const res = await callModelRaw(system, user, maxTokens, deadline); await logOrders(os, system0, res.v, res.model); return res;
}
let RR = Math.floor(Math.random() * 10);
async function callModelRaw(system: string, user: string, maxTokens = 4000, deadline = 0): Promise<{ v: any; model: string; usage: any }> {
  const left = () => (deadline ? deadline - Date.now() : Infinity);
  if (left() < 25000) throw new Error("BUDGET_EXHAUSTED before model call");
  let last = "";
  const zz = await quotaSleeping();
  // t280：簡單任務（短、非推理／法律／即時／小說）先給小模型；Groq 額度睡眠時，簡單任務不看 token 預算也先給小模型。失敗就走原路徑。
  const pm = String((await poolConfig()).pool_smallmodel?.mode || "simple_first");
  // 以正式角色白名單判斷小模型資格，避免僅憑 novel_writer 身分推定大模型組。
  const smallEligible = CUR_AGENT ? await mayUseSmall(CUR_AGENT) : false;
  if (smallEligible && !CUR_NOVEL && (pm === "small_only" || isSimple(user, maxTokens) || (zz && isSimple(user, maxTokens, true)))) {
    const sm = await smallJson(system, user, maxTokens, CUR_AGENT!).catch(() => null); if (sm) return sm;
  }
  if (zz) throw new Error("LLM_FAILED 429 QUOTA_SLEEP until " + new Date(zz).toISOString()); // city1：額度睡眠中不打 Groq
  const KS = envs("GROQ_API_KEY"); const off = KS.length ? (RR++ % KS.length) : 0; // pd1：輪流從不同金鑰開始，平均分攤免費額度
  for (const k of [...KS.slice(off), ...KS.slice(0, off)]) {
    try {
      const r = await fetch("https://api.groq.com/openai/v1/chat/completions", { method: "POST", headers: { Authorization: "Bearer " + k, "Content-Type": "application/json" }, signal: AbortSignal.timeout(Math.max(10000, Math.min(110000, left() - 15000))),
        body: JSON.stringify({ model: "openai/gpt-oss-120b", messages: [{ role: "system", content: system }, { role: "user", content: user }], response_format: { type: "json_object" }, max_tokens: maxTokens, reasoning_effort: "low", temperature: 0.7 }) });
      if (!r.ok) { last += " groq:" + r.status + (r.status === 429 ? ":" + (await r.text()).slice(0, 300).replace(/\s+/g, " ") : ""); continue; }
      const j = await r.json(); const t = String(j.choices?.[0]?.message?.content || ""); const m = t.match(/\{[\s\S]*\}/); if (!m) { last += " groq:nojson"; continue; }
      const u = j.usage || {}; return { v: JSON.parse(m[0]), model: "groq:" + (j.model || "openai/gpt-oss-120b"), usage: { prompt: u.prompt_tokens, completion: u.completion_tokens, total: u.total_tokens, request_id: j.id || r.headers.get("x-request-id") } };
    } catch (e) { last += " groq:" + String((e as any)?.message || e).slice(0, 60); }
  }
  if (/groq:429/.test(last)) { await quotaHit(last); throw new Error("LLM_FAILED 429 " + last); }
  if (left() < 25000) throw new Error("BUDGET_EXHAUSTED after groq:" + last.slice(0, 120)); // 預算不足時不再改走備援模型
  const v = await llm(system, user, { maxTokens: 3500, skipGemini: true }); return { v, model: String(v.__model || "llm"), usage: null };
}
let SHA = "";
async function repoSha() { if (SHA) return SHA; try { const r = await fetch("https://api.github.com/repos/m9wmtcb782-arch/AIVAULT/commits/main", { headers: { "User-Agent": "aivault-floor", Accept: "application/vnd.github+json" } }); if (r.ok) SHA = (await r.json()).sha || ""; } catch { /* ignore */ } return SHA || "main"; }
export const GENRES = ["穿越", "修仙", "科幻", "武俠", "推理", "愛情", "恐怖", "奇幻", "歷史", "都市", "懸疑", "仙俠", "賽博龐克", "校園", "冒險", "末日", "職場", "童話", "宮鬥", "軍事"];
export const NOVEL_ZONES = ["image", "video", "voice", "d3", "market", "research", "law", "medicine", "code", "guard"]; // 每本書固定一區，章節由該區不同的人接力
export const BOOK_TARGET = 100, CH_TARGET = 100, CH_CHARS = 3000, ACTIVE_BOOKS = 8, PREVIEW_CHAPTERS = 3;
async function ensureBooks() { // 續跑：同時進行 ACTIVE_BOOKS 本，總數到 BOOK_TARGET 為止
  const all = await rest("aivault_novel_books?select=id,status");
  const active = all.filter((b: any) => ["outline", "review", "serial"].includes(b.status)).length; const made = [];
  const anyApproved = (await rest("aivault_novel_books?approved=eq.true&select=id&limit=1")).length > 0;
  if (!anyApproved && all.length >= 1) return 0; // 第一本經擁有者核准前，其他 99 本先不開工
  for (let i = active; i < ACTIVE_BOOKS && all.length + made.length < BOOK_TARGET; i++) {
    const n = all.length + made.length, genre = GENRES[n % GENRES.length], zone = NOVEL_ZONES[n % NOVEL_ZONES.length];
    const [bk] = await rest("aivault_novel_books", { method: "POST", body: JSON.stringify({ genre, zone, target_chapters: CH_TARGET }) });
    const t = await enqueue(zone, `📖 構思原創${genre}長篇（${CH_TARGET} 章）大綱`, null, { novel: { stage: "outline", book: bk.id, genre } });
    if (t) await rest(`aivault_novel_books?id=eq.${bk.id}`, { method: "PATCH", body: JSON.stringify({ outline_task: t.id, outline_agent: t.agent_id }) }); made.push(bk.id);
  }
  return made.length;
}
async function nextChapter(bk: any, ch: number) {
  const ex = await rest(`aivault_pool_agent_tasks?source=eq.floor&status=in.(queued,running)&plan->novel->>book=eq.${bk.id}&select=id&limit=1`); if (ex.length) return;
  await enqueue(bk.zone, `📖 ${bk.genre}《${bk.title}》第 ${ch} 章`, null, { novel: { stage: "chapter", book: bk.id, genre: bk.genre, title: bk.title, ch, total: bk.target_chapters } });
}
const zl = (k: string) => ZONES.find((z) => z.key === k)?.label || k;

async function who(r: Request) {
  const tok = (r.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (SR && tok === SR) return { id: null as string | null, cron: true };
  try { // 排程：Action 用專案 service_role 金鑰（可能與函式內環境變數格式不同）→ 解析角色並向資料庫實際驗證
    const pl = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (pl.role === "service_role") { const ck = await fetch(URL0 + "/rest/v1/aivault_pool_agents?select=id&limit=1", { headers: { apikey: tok, Authorization: "Bearer " + tok } }); if (ck.ok) return { id: null as string | null, cron: true }; return null; }
  } catch { /* not a jwt */ }
  if (!tok || tok.split(".").length !== 3) return null;
  const u = await fetch(URL0 + "/auth/v1/user", { headers: { apikey: SR, Authorization: "Bearer " + tok } }).then((x) => x.ok ? x.json() : null).catch(() => null);
  const role = u?.app_metadata?.role; return u?.id && (role === "owner" || role === "admin") ? { id: u.id as string, cron: false } : null;
}
async function idleAgent(zone: string) {
  // 已核准子代理優先：必須同時符合 sp-* ID 與 spawned=true；舊基礎代理的 spawned 標記不作為子代理判定。
  const child = await rest(`aivault_pool_agents?spawned=eq.true&id=like.sp-*&zone=eq.${zone}&status=eq.idle&select=id&order=updated_at.asc&limit=1`).catch(() => []);
  if (child[0]?.id) return child[0].id;
  // 沒有可用子代理時，沿用原有工作區代理派工規則。
  const a = await rest(`aivault_pool_agents?or=(id.lt.ag-1,id.gte.ah)&zone=eq.${zone}&status=eq.idle&select=id&order=updated_at.asc&limit=1`);
  return a[0]?.id || null;
}
async function idleWriter(zone: string) { // t281：小說優先派給 100 位小說作家
  const ws = await rest(`aivault_pool_agent_roles?role=eq.novel_writer&select=agent_id`).catch(() => []); if (!ws.length) return null;
  const a = await rest(`aivault_pool_agents?id=in.(${ws.map((w: any) => w.agent_id).join(",")})&zone=eq.${zone}&status=eq.idle&select=id&order=updated_at.asc&limit=1`).catch(() => []);
  return a[0]?.id || null;
}
async function enqueue(zone: string, text: string, by: string | null, plan: any = null) {
  const ag = (plan?.novel ? await idleWriter(zone) : null) || await idleAgent(zone); if (!ag) return null;
  await rest(`aivault_pool_agents?id=eq.${ag}`, { method: "PATCH", body: JSON.stringify({ updated_at: new Date().toISOString() }) });
  const [t] = await rest("aivault_pool_agent_tasks", { method: "POST", body: JSON.stringify({ agent_id: ag, order_text: text, zone, source: "floor", kind: "work", status: "queued", max_steps: 1, created_by: by, ...(plan ? { plan } : {}) }) });
  return t;
}
async function ctxText(path?: string) {
  if (!path) return { text: "", url: null as string | null, sha: null as string | null };
  const sha = await repoSha();
  try { const r = await fetch(REPO_RAW.replace("/main/", "/" + sha + "/") + path, { signal: AbortSignal.timeout(15000) }); if (!r.ok) return { text: "", url: null, sha: null }; const t = await r.text();
    return { text: `\n\n【AIVAULT repo 檔案：${path} @ ${sha.slice(0, 7)}（前 9000 字）】\n` + t.slice(0, 9000), url: `https://github.com/m9wmtcb782-arch/AIVAULT/blob/${sha}/${path}`, sha }; } catch { return { text: "", url: null, sha: null }; }
}
function requiredListCount(taskText: string) {
  const matches = [...String(taskText || "").matchAll(/(?:列出|提出|提供|整理|說明|分析|至少|包含)\s*(\d{1,2})\s*(?:項|點|個|條|步驟|例|種)/g)];
  return matches.reduce((n, m) => Math.max(n, Number(m[1]) || 0), 0);
}
function countListItems(result: string) {
  return (String(result || "").match(/^\s*(?:(?:[-*•])\s+|\d{1,2}[.)、]\s*)\S.+$/gm) || []).length;
}
// 來源／事實查核任務：避免把沒有來源的年份、季度或日期寫成已確認事實。
function unsupportedDatedClaims(taskText: string, result: string) {
  if (!/(查核|查證|來源|事實|引用|證據|版本|日期核對)/.test(String(taskText || ""))) return [];
  const sentences = String(result || "").split(/(?<=[。！？!?；;])\s*|\n+/).map((x) => x.trim()).filter(Boolean);
  const dateClaim = /(?:19|20)\d{2}\s*(?:年(?:度|初|末)?|Q[1-4]|年\s*第?[一二三四]季)|(?:19|20)\d{2}[/-]\d{1,2}(?:[/-]\d{1,2})?/;
  const safeLabel = /(假設|虛構|僅示例|僅示意|待查證|尚未查證|未經查證|非真實資料|非事實)/;
  return sentences.filter((sentence) => dateClaim.test(sentence) && !/https?:\/\//i.test(sentence) && !safeLabel.test(sentence));
}

export async function runTask(t: any, think0 = callModel) {
  const started = new Date().toISOString();
  let think = think0;
  let a: any = null;
  let z: any = ZONES[0];
  let agentMarkedRunning = false;
  let draftResult = ""; // 品質閘門失敗時保留草稿，供擁有者查核，不當作完成成果。
  try {
    const [agent] = await rest(`aivault_pool_agents?id=eq.${t.agent_id}&select=*`);
    a = agent;
    if (!a) throw new Error("AGENT_NOT_FOUND");
    z = ZONES.find((x) => x.key === (t.zone || a.zone)) || ZONES[0];
    // 任務已由 floor() 的 queued→running 原子領取；這裡只標記代理狀態並讀取記憶。
    await rest(`aivault_pool_agents?id=eq.${a.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "running", updated_at: new Date().toISOString() }) });
    agentMarkedRunning = true;
    const mem = await rest(`aivault_pool_agent_memory?agent_id=eq.${a.id}&select=content&order=created_at.desc&limit=5`);
  const tpl = z.tasks.find((x) => x.t === t.order_text);
  const media = z.media ? `\n你所在的${z.label}區尚未串接${z.media}生成 API，所以只交付「企劃／腳本／提示詞」，成果第一行必須寫「【企劃稿・尚未生成${z.media}】」。` : "";
  const sys = a.persona + `\n你目前派駐在 AIVAULT 1000 人工作區的「${z.label}」區。成果只交給擁有者審核，絕不聲稱已對外發送、發布或購買。` + media + "\n你的記憶：\n" + (mem.map((m: any) => "- " + m.content).join("\n") || "（尚無）");
  const cx = await ctxText(tpl?.ctx);
  const nv = Array.isArray(t.plan) ? null : t.plan?.novel;
  // 任務明確禁止複製／提出子代理時，強制關閉 spawn，不受通用提示影響。
  const noSpawn = /(?:不得|禁止|不要|不可|不准|勿)[^。；;\n]{0,20}(?:提出|建立|新增|複製|生成|產生)?[^。；;\n]{0,12}(?:複製提案|複製代理|子代理)/.test(String(t.order_text || ""));
  const spawnRule = noSpawn ? "本任務明確禁止提出、建立或複製任何子代理；spawn 必須固定為 null。" : "若確有必要，可提出複製提案。";
  let user = `任務：${t.order_text}${cx.text}\n\n直接交付完整成果（繁體中文 Markdown，具體、可查證；不確定處標「待查證」）。${spawnRule}只輸出 JSON：{"result":"成果","lesson":"一句可重用經驗（寫入記憶）","spawn":null 或 {"specialty":"子代理專長","reason":"理由"}}`;
  let bk: any = null; if (nv?.book) bk = (await rest(`aivault_novel_books?id=eq.${nv.book}&select=*`))[0];
  let research: any[] = [], lessons = "";
  if (nv?.book) {
    const ls = await rest(`aivault_pool_agent_memory?or=(kind.eq.book:${nv.book},kind.eq.style_guide)&select=kind,content&order=created_at.desc&limit=10`);
    lessons = ls.map((m: any) => "- " + m.content).join("\n");
    if (nv.stage === "outline") { try { const wr = await webSearch(new Request("http://local", { method: "POST", body: JSON.stringify({ q: nv.genre + "小說 寫作技巧", n: 5 }) })); research = ((await wr.json()).results || []).slice(0, 5); } catch { /* 搜尋失敗不影響 */ } }
  }
  const lessonText = lessons ? `\n\n【擁有者的審稿意見與寫作守則（必須遵守）】\n${lessons}` : "";
  const researchText = research.length ? `\n\n【網路搜尋參考（${nv?.genre}寫作技巧，僅參考不抄襲）】\n` + research.map((x: any) => `- ${x.title}：${x.snippet}（${x.url}）`).join("\n") : "";
  if (nv?.stage === "outline") user = `任務：構思一部原創${nv.genre}長篇小說（繁體中文，避免模仿既有作品），共 ${CH_TARGET} 章、每章約 ${CH_CHARS} 字，全書約 ${CH_TARGET * CH_CHARS / 10000} 萬字。交付：書名、一句話賣點、主要角色（5–8 位，含動機與成長）、世界觀與規則、10 個篇章弧（每弧涵蓋 10 章，寫出該弧的因果推進、轉折與結尾鉤子；最後一弧收束全書）。只輸出 JSON：{"title":"書名","logline":"一句話賣點","result":"完整大綱（Markdown）","arcs":["第1–10章：…","第11–20章：…", "…共10項"],"lesson":"一句寫作經驗"}${nv.rewrite ? "\n這是依擁有者意見重寫的大綱。" : ""}${lessonText}${NOVEL_FORMAT_RULES}${researchText}`;
  if (nv?.stage === "chapter" && bk) {
    const arc = (bk.arcs || [])[Math.min(9, Math.floor((nv.ch - 1) / 10))] || "";
    const prev = await rest(`aivault_novel_chapters?book_id=eq.${bk.id}&ch=gte.${Math.max(1, nv.ch - 5)}&ch=lt.${nv.ch}&select=ch,title,text&order=ch.asc`);
    const last = prev[prev.length - 1];
    user = `你正在與工作區同事接力寫${bk.genre}長篇《${bk.title}》（共 ${bk.target_chapters} 章）。\n全書大綱（節錄）：\n${String(bk.outline || "").slice(0, 2500)}\n\n本章所屬篇章弧：${arc}\n近幾章標題：${prev.map((c: any) => "第" + c.ch + "章 " + (c.title || "")).join("／") || "（本章是開篇）"}\n${last ? "上一章結尾（必須自然銜接）：\n" + String(last.text).slice(-1200) + "\n" : ""}\n現在寫第 ${nv.ch} 章。繁體中文，約 ${CH_CHARS} 字（不少於 ${CH_CHARS - 500} 字），有場景、對白與內心描寫，推進篇章弧的因果，章末留鉤子${nv.ch === bk.target_chapters ? "（這是最終章，收束全書）" : ""}。只輸出 JSON：{"title":"章名","result":"本章完整正文","lesson":"一句寫作經驗"}${nv.rewrite ? "\n這是依擁有者意見重寫的一章。" : ""}${lessonText}${NOVEL_FORMAT_RULES}`; }
  CUR_AGENT = a.id; CUR_NOVEL = !!nv;
  if (nv && (await poolConfig()).novel_gemini?.enabled === true && await isNovelWriter(a.id)) { // t281：小說作家用 Gemini（預設關閉，待確認免費額度）
    think = async (s0: string, u0: string, mt = 4000) => { const v = await llm(s0, u0, { maxTokens: mt }); return { v, model: String(v.__model || "gemini"), usage: null }; };
  }
    const call = await think(sys, user, nv?.stage === "chapter" ? 8000 : 4000); const v = call.v;
    if (noSpawn) v.spawn = null; // 硬性防線：模型即使回傳 spawn，也不得建立提案。
    let result = String(v.result || "").trim(); if (nv?.book) result = normalizeNovelText(result); if (!nv && z.media && !result.startsWith("【企劃稿")) result = `【企劃稿・尚未生成${z.media}】\n` + result;
    draftResult = result;
    // 非小說工作成果至少 100 字；明確要求 N 項時，還必須有 N 個可辨識清單項目。
    // 只檢查清單數不足以攔截「只有企劃標籤」的空成果，因此同時檢查內容長度。
    const minChars = nv ? 0 : 100;
    if (minChars > 0 && result.length < minChars) {
      throw new Error(`QUALITY_GATE_FAILED min_chars=${minChars} actual_chars=${result.length}`);
    }
    const requiredItems = nv ? 0 : requiredListCount(t.order_text);
    const actualItems = countListItems(result);
    if (requiredItems > 0 && actualItems < requiredItems) {
      throw new Error(`QUALITY_GATE_FAILED required_items=${requiredItems} actual_items=${actualItems}`);
    }
    const unsupportedDates = unsupportedDatedClaims(t.order_text, result);
    if (unsupportedDates.length) {
      throw new Error(`QUALITY_GATE_FAILED unsupported_dated_claims=${unsupportedDates.length}`);
    }
    await rest(`aivault_pool_agent_tasks?id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify({ status: "done", result, review_status: "pending", steps: [{ type: "act", title: "完成", model: call.model, usage: call.usage, started_at: started, finished_at: new Date().toISOString(), source_url: cx.url || research[0]?.url || null, source_sha: cx.sha, research: research.map((x: any) => ({ title: x.title, url: x.url })), lessons_applied: lessons ? lessons.split("\n").length : 0 }], step_no: 1, updated_at: new Date().toISOString() }) });
    if (nv?.stage === "outline" && bk) { const title = String(v.title || "未命名").slice(0, 60); const arcs = (Array.isArray(v.arcs) ? v.arcs : []).slice(0, 10).map(String);
      await rest(`aivault_novel_books?id=eq.${bk.id}`, { method: "PATCH", body: JSON.stringify({ title, outline: (v.logline ? "**" + v.logline + "**\n\n" : "") + result, arcs, status: "review", updated_at: new Date().toISOString() }) });
      await rest(`aivault_pool_agent_tasks?id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify({ plan: { novel: { ...nv, title } }, order_text: `📖 ${nv.genre}長篇《${title}》大綱（核准後上架連載）` }) });
      await nextChapter({ ...bk, title }, 1); }
    if (nv?.stage === "chapter" && bk) {
      await rest("aivault_novel_chapters?on_conflict=book_id,ch", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ book_id: bk.id, ch: nv.ch, title: String(v.title || "").slice(0, 80), text: result, chars: result.length, agent_id: a.id, task_id: t.id, model: call.model, usage: call.usage, review_status: "pending" }) });
      const cs = await rest(`aivault_novel_chapters?book_id=eq.${bk.id}&select=chars`); const done = cs.length, chars = cs.reduce((x: number, c: any) => x + (c.chars || 0), 0);
      await rest(`aivault_novel_books?id=eq.${bk.id}`, { method: "PATCH", body: JSON.stringify({ chapters_done: done, chars, status: done >= bk.target_chapters ? "done" : bk.status, updated_at: new Date().toISOString() }) });
      // t280：恢復人工審核——每一章都留在待審（review_status=pending），核准後才上書架（原本第 3 章後改為 null、不審）
      if (!nv.rewrite && nv.ch < bk.target_chapters && (bk.approved || nv.ch < PREVIEW_CHAPTERS)) await nextChapter(bk, nv.ch + 1); }
    if (research.length && nv?.book) await rest("aivault_pool_agent_memory", { method: "POST", body: JSON.stringify({ agent_id: a.id, kind: "research", task_id: t.id, content: `研究 ${nv.genre} 寫作：` + research.map((x: any) => x.title).join("；").slice(0, 450) }) });
    if (v.lesson) await rest("aivault_pool_agent_memory", { method: "POST", body: JSON.stringify({ agent_id: a.id, kind: "reflection", content: String(v.lesson).slice(0, 500), task_id: t.id }) });
    let spawned = false;
    if (!nv && v.spawn && v.spawn.specialty) {
      const c = await fetch(URL0 + "/rest/v1/aivault_pool_agent_tasks?kind=eq.spawn&review_status=in.(pending,approved)&select=id", { headers: { ...SRH, Prefer: "count=exact", Range: "0-0" } });
      const n = Number((c.headers.get("content-range") || "/0").split("/")[1]) || 0;
      if (n < SPAWN_CAP) { spawned = true; await rest("aivault_pool_agent_tasks", { method: "POST", body: JSON.stringify({ agent_id: a.id, zone: z.key, source: "floor", kind: "spawn", status: "done", review_status: "pending", max_steps: 1, order_text: `🧬 ${a.name} 提議複製一個子代理：${String(v.spawn.specialty).slice(0, 80)}`, result: `理由：${String(v.spawn.reason || "").slice(0, 600)}\n\n核准後會新增一筆子代理資料（繼承 ${a.name} 的人格與區域；上限 ${SPAWN_CAP}）。`, plan: [{ specialty: String(v.spawn.specialty).slice(0, 80) }] }) }); }
    }
    const s = a.stats || {}; s.tasks = (s.tasks || 0) + 1; s.ok = (s.ok || 0) + 1; s.last_at = new Date().toISOString();
    await rest(`aivault_pool_agents?id=eq.${a.id}`, { method: "PATCH", body: JSON.stringify({ status: "idle", stats: s, updated_at: new Date().toISOString() }) });
    return { id: t.id, agent: a.name, zone: z.key, ok: true, model: call.model, usage: call.usage, source_url: cx.url, spawned, preview: result.slice(0, 160) };
  } catch (e) {
    const message = String((e as any)?.message || e);
    const lim = /429|LLM_FAILED|BUDGET_EXHAUSTED/.test(message);
    // 僅回收仍為 running 的任務，避免覆寫已成功寫入 done 的結果。
    const draftNote = draftResult ? "\n【未通過成果草稿（未通過品質閘門，未核准）】\n" + draftResult.slice(0, 1800) : "";
    await rest(`aivault_pool_agent_tasks?id=eq.${t.id}&status=eq.running`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: lim ? "queued" : "failed", result: (lim ? "限流，稍後重試：" : "失敗：") + message.slice(0, 300) + draftNote, updated_at: new Date().toISOString() }) }).catch(() => null);
    if (agentMarkedRunning && a?.id) {
      await rest(`aivault_pool_agents?id=eq.${a.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "idle", updated_at: new Date().toISOString() }) }).catch(() => null);
    }
    return { id: t.id, agent: a?.name || t.agent_id, zone: z?.key || t.zone || null, ok: false, error: message.slice(0, 160) };
  }
}

let TOWN: { t: number; d: any } | null = null;
export async function floor(r: Request) {
  if (r.method === "OPTIONS") return new Response("ok", { headers: H });
  try {
    const b = await r.json().catch(() => ({})); const a = String(b.action || "");
    if (a === "novel_comments") { // t295：公開讀——只回已核准書籍的 approved 留言（人類＋AI，AI 有標記）
      const r0 = await listComments(String(b.book_id || ""), Number(b.ch) || undefined); return out(r0, r0.ok ? 200 : 404);
    }
    if (a === "shelf" || a === "shelf_chapter" || a === "novel_comment") { // 書架：任何已登入會員可讀「擁有者已核准」的書（連載中／完結）
      const tok = (r.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
      const uu = tok === SR || (await who(r))?.cron ? { id: "sr" } : await fetch(URL0 + "/auth/v1/user", { headers: { apikey: SR, Authorization: "Bearer " + tok } }).then((x) => x.ok ? x.json() : null).catch(() => null);
      if (!uu?.id) return out({ error: "login required" }, 401);
      if (a === "novel_comment") { if (uu.id === "sr" || uu.is_anonymous) return out({ error: "member only" }, 403); const r1 = await humanComment(uu, b); return out(r1, r1.ok ? 201 : (r1.error === "rate_limited" ? 429 : 400)); }
      if (a === "shelf") {
        const bks = await rest("aivault_novel_books?approved=eq.true&select=id,title,genre,outline,status,chapters_done,target_chapters,chars,updated_at&order=updated_at.desc");
        const chs = bks.length ? await rest(`aivault_novel_chapters?book_id=in.(${bks.map((x: any) => x.id).join(",")})&or=(review_status.is.null,review_status.eq.approved)&select=book_id,ch,title,chars,agent_id&order=ch.asc`) : [];
        bks.forEach((x: any) => { x.chapters = chs.filter((c: any) => c.book_id === x.id).map((c: any) => [c.ch, c.title, c.chars, c.agent_id]); });
        const cvs = bks.length ? await rest(`dark_star_ebooks?id=in.(${bks.map((x: any) => x.id).join(",")})&select=id,cover_url,cover_source`).catch(() => []) : []; // t318：書架封面（只讀封面欄位）
        bks.forEach((x: any) => { const c = cvs.find((y: any) => y.id === x.id); x.cover_url = c?.cover_url || null; x.cover_source = c?.cover_source || null; });
        return out({ ok: true, books: bks, genres: GENRES });
      }
      const id = String(b.book_id || "").replace(/[^0-9a-f-]/g, ""), ch = Math.max(1, Number(b.ch) || 1);
      const [bk] = await rest(`aivault_novel_books?id=eq.${id}&approved=eq.true&select=id,title`); if (!bk) return out({ error: "not found" }, 404);
      const [c] = await rest(`aivault_novel_chapters?book_id=eq.${id}&ch=eq.${ch}&or=(review_status.is.null,review_status.eq.approved)&select=ch,title,text,chars,agent_id,model,created_at`);
      const nm = c?.agent_id ? (await rest(`aivault_pool_agents?id=eq.${c.agent_id}&select=name`))[0]?.name : null;
      return out({ ok: true, book: bk, chapter: c ? { ...c, agent_name: nm } : null });
    }
    if (a === "town" && TOWN && Date.now() - TOWN.t < 20000) return out(TOWN.d); // 公開彙總快取 20 秒
    if (a === "town") { // 公開（含未登入）：只回匿名彙總——代理 id＋領域類別、狀態、區域；不含名字、任務內容、成果、審核
      const ag = await rest("aivault_pool_agents?or=(id.lt.ag-1,id.gte.ah)&select=id,domain&order=id.asc&limit=1400");
      const ts = await rest("aivault_pool_agent_tasks?source=eq.floor&select=agent_id,zone,status,review_status,updated_at&order=updated_at.desc&limit=1000");
      const st: any[] = []; const seen = new Set<string>(); const counts: Record<string, number> = {};
      for (const t of ts) {
        const k = t.status === "running" ? "running" : t.status === "queued" ? "queued" : t.status === "failed" ? "failed" : t.review_status === "pending" ? "review" : t.review_status === "approved" ? "approved" : t.review_status === "rejected" ? "rejected" : "done";
        counts[k] = (counts[k] || 0) + 1;
        if (t.agent_id && !seen.has(t.agent_id)) { seen.add(t.agent_id); st.push([t.agent_id, k, String(t.zone || ""), "work", "p" + st.length, t.updated_at]); }
      }
      const day0 = new Date(Date.now() + 8 * 3600e3); day0.setUTCHours(0, 0, 0, 0); const since = new Date(day0.getTime() - 8 * 3600e3).toISOString();
      const dc = await fetch(URL0 + `/rest/v1/aivault_pool_agent_tasks?status=eq.done&kind=neq.spawn&updated_at=gte.${since}&select=id`, { headers: { ...SRH, Prefer: "count=exact", Range: "0-0" } });
      const done_today = Number((dc.headers.get("content-range") || "/0").split("/")[1]) || 0;
      const mem = (await rest(`aivault_pool_agent_memory?created_at=gte.${new Date(Date.now() - 2 * 3600e3).toISOString()}&select=agent_id,created_at&order=created_at.desc&limit=300`).catch(() => [])).map((m: any) => [m.agent_id, "m", m.created_at]);
      const cmd = (await rest("aivault_floor_commands?select=id,body,created_at&order=created_at.desc&limit=5").catch(() => []));
      const os = (await rest("aivault_floor_state?k=eq.owner&select=v,updated_at").catch(() => []))[0];
      const seenAt = os ? Date.parse(os.updated_at) : 0, lastCmd = cmd[0] ? Date.parse(cmd[0].created_at) : 0;
      TOWN = { t: Date.now(), d: { ok: true, public: true, agents: ag.map((x: any) => [x.id, x.domain]), states: st, counts, review: counts.review || 0, done_today, mem, commands: cmd, owner_online: Date.now() - Math.max(seenAt, lastCmd) < 10 * 60e3, server_time: new Date().toISOString() } }; return out(TOWN.d);
    }
    const u = await who(r); if (!u) return out({ error: "owner only" }, 403);
    if (a === "owner_ping" || a === "command") {
      if (u.cron || !u.id) return out({ error: "owner only" }, 403);
      await rest("aivault_floor_state", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ k: "owner", v: { online: true }, updated_at: new Date().toISOString() }) });
      if (a === "owner_ping") return out({ ok: true });
      const text = String(b.text || "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 500); if (!text) return out({ error: "empty" }, 400);
      const zone = /程式|code|bug|網站|repo|部署|api/i.test(text) ? "code" : /資安|駭客|防禦|衛士|安全/.test(text) ? "guard" : /研究|搜尋|調查|論文|資料/.test(text) ? "research" : /法律|合約/.test(text) ? "law" : /醫/.test(text) ? "medicine" : /圖|畫|設計/.test(text) ? "image" : /影片|視頻|動畫/.test(text) ? "video" : /聲音|語音|音樂/.test(text) ? "voice" : /3D|模型/i.test(text) ? "d3" : "market";
      const [c] = await rest("aivault_floor_commands", { method: "POST", body: JSON.stringify({ body: text, zone, created_by: u.id }) });
      const t = await enqueue(zone, "📣 擁有者指令：" + text, u.id, { command: c.id }).catch(() => null);
      TOWN = null; if (t) await rest(`aivault_floor_commands?id=eq.${c.id}`, { method: "PATCH", body: JSON.stringify({ task_id: t.id }) });
      return out({ ok: true, command: { id: c.id, zone, zone_label: zl(zone), task_id: t?.id || null, queued: !!t } });
    }
    if (a === "child_metrics") {
      // 僅擁有者可讀；只彙總既有 sp-* 子代理資料，不建立任務、不修改名冊。
      const [agents, tasks] = await Promise.all([
        rest("aivault_pool_agents?id=like.sp-*&spawned=eq.true&select=id,name,zone,status,stats,created_at&order=id.asc&limit=100"),
        rest("aivault_pool_agent_tasks?agent_id=like.sp-*&select=id,agent_id,zone,kind,status,review_status,steps,created_at,updated_at&order=created_at.desc&limit=5000")
      ]);
      const byAgent: Record<string, any> = {};
      const byZone: Record<string, any> = {};
      const byModel: Record<string, any> = {};
      const totals: any = { tasks: tasks.length, done: 0, failed: 0, queued: 0, running: 0, review_pending: 0, approved: 0, rejected: 0, tokens: 0, prompt_tokens: 0, completion_tokens: 0, measured_usage_tasks: 0, usage_unavailable_tasks: 0 };
      for (const ag of agents) byAgent[ag.id] = { id: ag.id, name: ag.name, zone: ag.zone, status: ag.status, stats: ag.stats || {}, tasks: 0, done: 0, failed: 0, queued: 0, running: 0, review_pending: 0, tokens: 0, models: {} };
      for (const t of tasks) {
        const ag = byAgent[t.agent_id]; if (!ag) continue;
        ag.tasks++;
        const z = byZone[t.zone || ag.zone || "unknown"] ||= { agents: 0, tasks: 0, done: 0, failed: 0, queued: 0, running: 0, tokens: 0 };
        z.tasks++;
        if (t.status === "done") { totals.done++; ag.done++; z.done++; }
        else if (t.status === "failed") { totals.failed++; ag.failed++; z.failed++; }
        else if (t.status === "queued") { totals.queued++; ag.queued++; z.queued++; }
        else if (t.status === "running") { totals.running++; ag.running++; z.running++; }
        // 只有已完成的任務才進入人工審核統計；queued/running 不應算待審。
        if (t.status === "done" && t.review_status === "pending") { totals.review_pending++; ag.review_pending++; }
        if (t.status === "done" && t.review_status === "approved") totals.approved++;
        if (t.status === "done" && t.review_status === "rejected") totals.rejected++;
        const step = Array.isArray(t.steps) ? t.steps[0] || {} : {};
        const usage = step.usage && typeof step.usage === "object" ? step.usage : null;
        const model = String(step.model || "unknown");
        if (usage && Number.isFinite(Number(usage.total))) {
          const total = Number(usage.total) || 0, prompt = Number(usage.prompt) || 0, completion = Number(usage.completion) || 0;
          totals.tokens += total; totals.prompt_tokens += prompt; totals.completion_tokens += completion; totals.measured_usage_tasks++;
          ag.tokens += total; z.tokens += total;
          const m = byModel[model] ||= { tasks: 0, tokens: 0 }; m.tasks++; m.tokens += total;
          ag.models[model] = (ag.models[model] || 0) + total;
        } else if (t.status === "done") totals.usage_unavailable_tasks++;
      }
      for (const ag of agents) { const z = byZone[ag.zone || "unknown"] ||= { agents: 0, tasks: 0, done: 0, failed: 0, queued: 0, running: 0, tokens: 0 }; z.agents++; }
      return out({ ok: true, generated_at: new Date().toISOString(), cap: SPAWN_CAP, agent_count: agents.length, totals, by_zone: byZone, by_model: byModel, agents: Object.values(byAgent) });
    }
    if (a === "floor") {
      const ts = await rest("aivault_pool_agent_tasks?source=eq.floor&select=id,agent_id,zone,kind,status,review_status,order_text,updated_at&order=updated_at.desc&limit=1000");
      const st: any[] = []; const seen = new Set<string>(); const counts: Record<string, number> = {}; const zones: Record<string, any> = {};
      for (const t of ts) {
        const k = t.status === "running" ? "running" : t.status === "queued" ? "queued" : t.status === "failed" ? "failed" : t.review_status === "pending" ? "review" : t.review_status === "approved" ? "approved" : t.review_status === "rejected" ? "rejected" : "done";
        counts[k] = (counts[k] || 0) + 1; const z = zones[t.zone] = zones[t.zone] || {}; z[k] = (z[k] || 0) + 1;
        if (t.agent_id && !seen.has(t.agent_id)) { seen.add(t.agent_id); st.push([t.agent_id, k, String(t.order_text).replace(/^🧬\s*/, "").slice(0, 28), t.kind, t.id, t.updated_at]); }
      }
      // 真實統計：今日（台北）完成數、近 2 小時寫入記憶的代理、近 24 小時核准複製出的子代理
      const day0 = new Date(Date.now() + 8 * 3600e3); day0.setUTCHours(0, 0, 0, 0); const since = new Date(day0.getTime() - 8 * 3600e3).toISOString();
      const [dc, rc] = await Promise.all([
        fetch(URL0 + `/rest/v1/aivault_pool_agent_tasks?status=eq.done&kind=neq.spawn&updated_at=gte.${since}&select=id`, { headers: { ...SRH, Prefer: "count=exact", Range: "0-0" } }),
        fetch(URL0 + "/rest/v1/aivault_pool_agent_tasks?source=eq.floor&status=eq.done&review_status=eq.pending&select=id", { headers: { ...SRH, Prefer: "count=exact", Range: "0-0" } }),
      ]);
      const done_today = Number((dc.headers.get("content-range") || "/0").split("/")[1]) || 0;
      const review_pending = Number((rc.headers.get("content-range") || "/0").split("/")[1]) || 0;
      counts.review = review_pending;
      const mem = (await rest(`aivault_pool_agent_memory?created_at=gte.${new Date(Date.now() - 2 * 3600e3).toISOString()}&select=agent_id,kind,created_at&order=created_at.desc&limit=300`).catch(() => [])).map((m: any) => [m.agent_id, m.kind, m.created_at]);
      const spawns = (await rest(`aivault_pool_agents?id=like.sp-*&spawned=eq.true&select=id,parent_agent_id,created_at&order=created_at.desc&limit=50`).catch(() => [])).map((c: any) => [c.id, c.parent_agent_id, c.created_at]);
      return out({ ok: true, states: st, review: counts.review || 0, counts, zones, done_today, mem, spawns, server_time: new Date().toISOString() });
    }
    if (a === "reviews") {
      const ts = await rest("aivault_pool_agent_tasks?source=eq.floor&status=eq.done&review_status=eq.pending&select=id,agent_id,zone,kind,order_text,result,plan,updated_at&order=updated_at.desc&limit=" + Math.min(1000, Math.max(1, Number(b.limit) || 50)));
      const ids = [...new Set(ts.map((t: any) => t.agent_id))].join(",");
      const ns = ids ? await rest(`aivault_pool_agents?id=in.(${ids})&select=id,name`) : [];
      ts.forEach((t: any) => { t.agent_name = ns.find((n: any) => n.id === t.agent_id)?.name; t.zone_label = zl(t.zone); });
      return out({ ok: true, tasks: ts });
    }
    if (a === "review") {
      if (u.cron) return out({ error: "owner only" }, 403);
      const id = String(b.task_id || "").replace(/[^0-9a-f-]/g, ""); const d = String(b.decision || "");
      if (!["approve", "reject", "comment"].includes(d)) return out({ error: "decision" }, 400);
      const [t] = await rest(`aivault_pool_agent_tasks?id=eq.${id}&select=*`); if (!t) return out({ error: "not found" }, 404);
      // 只允許已完成且尚待審核的成果進行核准／退回，避免 queued/running 任務被誤核准。
      if (t.status !== "done") return out({ error: "task_not_completed", status: t.status }, 409);
      if (d !== "comment" && t.review_status !== "pending") return out({ error: "task_already_reviewed", review_status: t.review_status }, 409);
      const patch: any = { review_comment: String(b.comment || "").slice(0, 2000) || t.review_comment, updated_at: new Date().toISOString() };
      if (d !== "comment") { patch.review_status = d === "approve" ? "approved" : "rejected"; patch.reviewed_at = new Date().toISOString(); }
      let child = null;
      if (d === "approve" && t.kind === "spawn" && t.review_status === "pending") {
        // 子代理建立與提案核准在資料庫同一交易中完成；advisory lock 防止併發核准撞 ID／突破上限。
        child = await rest("rpc/aivault_approve_spawn", { method: "POST", body: JSON.stringify({ p_task_id: id }) });
      }
      const nvr = Array.isArray(t.plan) ? null : t.plan?.novel;
      if (nvr?.stage === "outline" && nvr.book && d !== "comment") { const [bk] = await rest(`aivault_novel_books?id=eq.${nvr.book}&select=*`);
        if (bk && d === "approve") { await rest(`aivault_novel_books?id=eq.${bk.id}`, { method: "PATCH", body: JSON.stringify({ approved: true, status: bk.chapters_done >= bk.target_chapters ? "done" : "serial" }) });
          if (bk.chapters_done < bk.target_chapters) await nextChapter({ ...bk, approved: true }, bk.chapters_done + 1); }
        if (bk && d === "reject") { await rest(`aivault_novel_books?id=eq.${bk.id}`, { method: "PATCH", body: JSON.stringify({ status: "outline" }) }); await enqueue(bk.zone, `📖 依擁有者意見重寫${bk.genre}長篇大綱`, null, { novel: { stage: "outline", book: bk.id, genre: bk.genre, rewrite: true } }); } }
      if (nvr?.book && b.comment) { // 品質循環：意見寫進「這本書的守則」與全體寫作守則，之後每一章都會讀到
        await rest("aivault_pool_agent_memory", { method: "POST", body: JSON.stringify([{ agent_id: t.agent_id, kind: "book:" + nvr.book, task_id: t.id, content: `擁有者對${nvr.stage === "outline" ? "大綱" : "第" + nvr.ch + "章"}的意見：${String(b.comment).slice(0, 450)}` }, { agent_id: t.agent_id, kind: "style_guide", task_id: t.id, content: `寫作守則（擁有者）：${String(b.comment).slice(0, 450)}` }]) }); }
      if (nvr?.stage === "chapter" && nvr.book && d !== "comment") await rest(`aivault_novel_chapters?book_id=eq.${nvr.book}&ch=eq.${nvr.ch}`, { method: "PATCH", body: JSON.stringify({ review_status: d === "approve" ? "approved" : "rejected" }) }).catch(() => null); // t280：章節審核結果決定是否上書架
      if (nvr?.stage === "chapter" && nvr.book && d === "reject") { const [bk] = await rest(`aivault_novel_books?id=eq.${nvr.book}&select=*`); if (bk) await enqueue(bk.zone, `📖 依擁有者意見重寫《${bk.title}》第 ${nvr.ch} 章`, null, { novel: { ...nvr, rewrite: true } }); }
      if (b.comment) await rest("aivault_pool_agent_memory", { method: "POST", body: JSON.stringify({ agent_id: t.agent_id, kind: "owner_feedback", content: `擁有者${d === "approve" ? "核准" : d === "reject" ? "退回" : "留言"}：${String(b.comment).slice(0, 400)}`, task_id: t.id }) });
      const [n] = await rest(`aivault_pool_agent_tasks?id=eq.${id}`, { method: "PATCH", body: JSON.stringify(patch) });
      return out({ ok: true, task: { id: n.id, review_status: n.review_status }, child });
    }
    if (a === "ledger") {
      const off = Math.max(0, Number(b.offset) || 0), lim = Math.min(100, Number(b.limit) || 40);
      let q = "aivault_pool_agent_tasks?source=eq.floor&select=id,agent_id,zone,kind,status,review_status,review_comment,order_text,result,steps,created_at,updated_at,reviewed_at&order=updated_at.desc";
      if (b.agent_id) q += "&agent_id=eq." + String(b.agent_id).replace(/[^\w-]/g, ""); if (b.zone) q += "&zone=eq." + String(b.zone).replace(/[^\w]/g, "");
      const rr = await fetch(URL0 + "/rest/v1/" + q, { headers: { ...SRH, Prefer: "count=exact", Range: `${off}-${off + lim - 1}` } }); const rows = rr.ok ? await rr.json() : [];
      const ids = [...new Set(rows.map((t: any) => t.agent_id))].join(","); const ns = ids ? await rest(`aivault_pool_agents?id=in.(${ids})&select=id,name`) : [];
      return out({ ok: true, total: Number((rr.headers.get("content-range") || "/0").split("/")[1]) || 0, rows: rows.map((t: any) => { const s0 = (t.steps || [])[0] || {}; return { id: t.id, agent_id: t.agent_id, agent_name: ns.find((n: any) => n.id === t.agent_id)?.name, zone: t.zone, zone_label: zl(t.zone), kind: t.kind, status: t.status, review_status: t.review_status, review_comment: t.review_comment, task: t.order_text, result: t.result, model: s0.model || null, usage: s0.usage || null, started_at: s0.started_at || t.created_at, finished_at: s0.finished_at || null, source_url: s0.source_url || null, research: s0.research || [], lessons_applied: s0.lessons_applied || 0, created_at: t.created_at, reviewed_at: t.reviewed_at }; }) });
    }
    if (a === "novels") {
      const bks = await rest("aivault_novel_books?select=id,title,genre,zone,status,approved,chapters_done,target_chapters,chars,outline_agent,created_at,updated_at&order=created_at.asc");
      const tot = bks.reduce((x: number, b: any) => x + (b.chars || 0), 0);
      const since = new Date(Date.now() - 86400000).toISOString(); const day = await rest(`aivault_novel_chapters?created_at=gte.${since}&select=chars,usage`);
      const dayTok = day.reduce((x: number, c: any) => x + (c.usage?.total || 0), 0), dayChars = day.reduce((x: number, c: any) => x + (c.chars || 0), 0);
      const goal = BOOK_TARGET * CH_TARGET * CH_CHARS;
      return out({ ok: true, books: bks, total_chars: tot, goal_chars: goal, last24h: { chapters: day.length, chars: dayChars, tokens: dayTok }, eta_days: dayChars ? Math.round((goal - tot) / dayChars) : null });
    }
    if (a === "approved") { // 供其他 AIVAULT 工具取用（也可直接讀 view aivault_pool_approved_outputs）
      let q = "aivault_pool_approved_outputs?select=*&order=reviewed_at.desc&limit=" + Math.min(100, Number(b.limit) || 30); if (b.zone) q += "&zone=eq." + String(b.zone).replace(/[^\w]/g, "");
      return out({ ok: true, outputs: await rest(q) });
    }
    // ---------- t280/t281/t282：協作池小模型（網搜摘要、機器人留言審核）----------
    if (a === "search_summary") { // 擁有者／排程：網搜 → 小模型摘要（附來源）
      const q = String(b.q || "").trim().slice(0, 200); if (q.length < 2) return out({ error: "q" }, 400);
      return out(await searchSummary(q, String(b.agent_id || "research-summarizer").slice(0, 64), webResults));
    }
    if (a === "bot_post_dispatch") { // 暗星排程：派一小批代理寫留言草稿 → 只進待審佇列，不發布
      // t286：前 100 位的留言只走大模型（Groq 免費層 callModelRaw；Gemini 旗標開啟才用 Gemini）。額度睡眠／失敗就跳過，不用小模型。
      const large = async (agentId: string, asg: any) => {
        if (await quotaSleeping()) return null;
        const sys = "你是 AIVAULT 協作池代理，一律使用繁體中文。只輸出 JSON：{\"post\":\"一句話留言（40 字內，不含網址、不含個人資料、不做法律或醫療建議）\"}";
        const usr = `版面：${asg.target}\n主題：${asg.topic}\n角度：${asg.angle}` + ((asg.sources || []).length ? "\n參考：\n" + asg.sources.map((x: any) => "- " + x.title).join("\n") : "");
        const prevA = CUR_AGENT, prevN = CUR_NOVEL; CUR_AGENT = agentId; CUR_NOVEL = true; // CUR_NOVEL=true：callModelRaw 不會嘗試小模型
        try {
          const useGemini = (await poolConfig()).novel_gemini?.enabled === true;
          const v = useGemini ? await llm(sys, usr, { maxTokens: 200 }) : (await callModelRaw(sys, usr, 300)).v;
          const t = String(v?.post || "").trim(); return t ? { text: t, model: String(v?.__model || (useGemini ? "gemini" : "groq:openai/gpt-oss-120b")) } : null;
        } catch { return null; } finally { CUR_AGENT = prevA; CUR_NOVEL = prevN; }
      };
      return out(await dispatchDrafts(webResults, Number(b.n) || undefined, b.dry_run === true, large));
    }
    if (a === "novel_review_dispatch") { // t295/t296：暗星派工——固定書評員名冊逐一讀章節寫一句書評 → 只進待審佇列
      // t297：大模型書評員走大模型（Groq 免費層；Gemini 旗標開啟才用 Gemini）；額度睡眠／失敗就跳過，不用小模型
      const largeReview = async (agentId: string, x: any) => {
        if (await quotaSleeping()) return null;
        const sys = "你是 AIVAULT 協作池的讀者代理，一律使用繁體中文。讀完小說原文後寫一句書評（50 字內，具體、不劇透結局、不人身攻擊、不含網址與個人資料），並逐字摘出原文 8–30 字作為引用。只輸出 JSON：{\"review\":\"…\",\"quote\":\"…\"}";
        const usr = `書名：《${x.title}》第 ${x.ch} 章\n評論角度：${x.angle}\n原文：\n${x.text}`;
        const prevA = CUR_AGENT, prevN = CUR_NOVEL; CUR_AGENT = agentId; CUR_NOVEL = true; // CUR_NOVEL=true：callModelRaw 不會嘗試小模型
        try {
          const useGemini = (await poolConfig()).novel_gemini?.enabled === true;
          const v = useGemini ? await llm(sys, usr, { maxTokens: 300 }) : (await callModelRaw(sys, usr, 400)).v;
          const rv = String(v?.review || "").trim(); return rv ? { review: rv, quote: String(v?.quote || "").trim(), model: String(v?.__model || (useGemini ? "gemini" : "groq:openai/gpt-oss-120b")) } : null;
        } catch { return null; } finally { CUR_AGENT = prevA; CUR_NOVEL = prevN; }
      };
      return out(await dispatchReviews(Number(b.n) || undefined, b.dry_run === true, largeReview));
    }
    if (a === "novel_review_release") { // t295：暗星指令釋出已核准書評（僅擁有者；每次／每天上限）
      if (u.cron || !u.id) return out({ error: "owner only" }, 403);
      return out(await rest("rpc/aivault_novel_review_release", { method: "POST", body: JSON.stringify({ p_limit: Math.min(200, Number(b.n) || 20), p_actor: "technical-dark-star:" + u.id }) }));
    }
    if (a === "bot_post_release") { // t283：暗星指令——一次釋出已核准批次（僅擁有者；有每次／每小時／每天上限）
      if (u.cron || !u.id) return out({ error: "owner only" }, 403);
      return out(await rest("rpc/aivault_bot_post_release", { method: "POST", body: JSON.stringify({ p_limit: Math.min(1000, Number(b.n) || 50), p_actor: "technical-dark-star:" + u.id }) }));
    }
    if (a === "bot_posts") {
      const st = ["pending", "blocked", "approved", "rejected", "posted", "failed"].includes(String(b.status)) ? String(b.status) : "pending";
      const tg = b.target === "novel" ? "&target=eq.novel" : b.target === "world_chat" ? "&target=eq.world_chat" : "";
      return out({ ok: true, posts: await rest(`aivault_bot_posts?status=eq.${st}${tg}&select=*&order=created_at.desc&limit=${Math.min(200, Number(b.limit) || 50)}`) });
    }
    if (a === "bot_post_review") { // 只有擁有者／管理員（不接受排程金鑰）
      if (u.cron || !u.id) return out({ error: "owner only" }, 403);
      const id = Number(b.post_id) || 0; const d = String(b.decision || "");
      if (!["approve", "reject"].includes(d)) return out({ error: "decision" }, 400);
      const [p] = await rest(`aivault_bot_posts?id=eq.${id}&select=*`); if (!p) return out({ error: "not found" }, 404);
      if (!["pending", "approved", "blocked"].includes(p.status)) return out({ error: "status " + p.status }, 409);
      if (d === "approve" && p.status === "blocked" && b.override !== true) return out({ error: "blocked by checks: " + (p.checks?.issues || []).join(",") }, 409);
      await rest(`aivault_bot_posts?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status: d === "approve" ? "approved" : "rejected", reviewed_by: u.id, reviewed_at: new Date().toISOString(), review_comment: String(b.comment || "").slice(0, 500) || null }) });
      await rest("aivault_audit_events", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ actor: u.id, action: "bot_post_" + d, target: "bot_post:" + id, detail: { agent_id: p.agent_id } }) }).catch(() => null);
      const pub = d === "approve" ? await rest("rpc/aivault_bot_post_publish", { method: "POST", body: JSON.stringify({ p_id: id, p_actor: u.id }) }) : null;
      return out({ ok: true, post_id: id, decision: d, publish: pub });
    }
    if (a === "enqueue") {
      const z = ZONES.find((x) => x.key === b.zone); const text = String(b.text || "").trim().slice(0, 2000);
      if (!z || !text) return out({ error: "zone/text" }, 400); const t = await enqueue(z.key, text, u.id); return out({ ok: !!t, task: t });
    }
    if (a === "seed") {
      const made: any[] = [];
      for (const z of ZONES) for (const tp of z.tasks) {
        const ex = await rest(`aivault_pool_agent_tasks?source=eq.floor&zone=eq.${z.key}&order_text=eq.${encodeURIComponent(tp.t)}&select=id&limit=1`);
        if (ex.length) continue; const t = await enqueue(z.key, tp.t, u.id); if (t) made.push(t.id);
      }
      return out({ ok: true, queued: made.length });
    }
    if (a === "cycle") {
      const n = Math.min(6, Math.max(1, Number(b.n) || 3));
      // tb3：background=true 時先回應（避開 150 秒閘道逾時），任務用 EdgeRuntime.waitUntil 在背景跑完並寫回 DB（Pro 牆鐘 400 秒，預算 330 秒）
      // deno-lint-ignore no-explicit-any
      const RT = (globalThis as any).EdgeRuntime; const bgMode = b.background === true && RT && typeof RT.waitUntil === "function";
      const T0 = Date.now(), DL = T0 + (bgMode ? 330000 : Math.min(125000, Math.max(30000, Number(b.budget_ms) || 120000))); // tb1：Edge 上限 150 秒，預留回應時間
      const think = (s0: string, u0: string, m?: number) => callModel(s0, u0, m, DL);
      // 卡住超過 15 分鐘的 running 任務退回 queued；不改動任務內容或審核狀態。
      // 子代理佇列獨立查詢，避免大量較早的基礎代理任務把 sp-* 任務擠出候選視窗。
      const [, baseCand, childCand] = await Promise.all([
        rest(`aivault_pool_agent_tasks?source=eq.floor&status=eq.running&updated_at=lt.${new Date(Date.now() - 900000).toISOString()}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "queued" }) }).catch(() => null),
        rest(`aivault_pool_agent_tasks?source=eq.floor&status=eq.queued&kind=eq.work&select=*&order=created_at.asc&limit=40`),
        rest(`aivault_pool_agent_tasks?source=eq.floor&status=eq.queued&kind=eq.work&agent_id=like.sp-*&select=*&order=created_at.asc&limit=100`),
      ]);
      // 合併並去重；擁有者指令仍最高，接著處理已核准子代理，再處理小說與一般任務。
      const merged = new Map<string, any>();
      for (const c of [...(childCand || []), ...(baseCand || [])]) if (c?.id && !merged.has(c.id)) merged.set(c.id, c);
      const cand = [...merged.values()];
      const pri = (x: any) => (x.plan?.command ? 3 : String(x.agent_id || "").startsWith("sp-") ? 2 : x.plan?.novel ? 1 : 0);
      cand.sort((x: any, y: any) => pri(y) - pri(x) || String(x.created_at || "").localeCompare(String(y.created_at || "")));
      const q: any[] = [];
      for (const c of cand) { q.push(c); if (q.length >= n) break; }
      // 沒有媒體金鑰的區不待命：佇列不足就派原創小說大綱（之後自動分章給同區其他人）
      let newBooks = 0; // tb2：開書移到執行任務之後、且仍有預算時才做
      if (!q.length) { // 佇列空：從各區範本輪流補一件（真實任務，不是假動作）
        const z = ZONES[Math.floor(Date.now() / 1800000) % ZONES.length]; const tp = z.tasks[Math.floor(Date.now() / 18000000) % z.tasks.length];
        const t = await enqueue(z.key, tp.t + "（第 " + new Date().toISOString().slice(0, 10) + " 輪，請參考你的記憶改進上次的成果）", null); if (t) q = [t];
      }
      const results: any[] = []; let budgetStop = false;
      const work = async () => {
      for (const t of q) {
        if (DL - Date.now() < 45000) { budgetStop = true; break; } // 剩餘不足 45 秒不開新任務，留給下一輪
        // 原子領取：同一任務只允許一個並行 floor cycle 從 queued 改為 running。
        const claimed = await rest(`aivault_pool_agent_tasks?id=eq.${t.id}&status=eq.queued&select=id`, { method: "PATCH", headers: { Prefer: "return=representation" }, body: JSON.stringify({ status: "running", updated_at: new Date().toISOString() }) });
        if (!Array.isArray(claimed) || !claimed.length) continue; // 已被其他 cycle 領取，不重複執行
        const r0 = await runTask(t, think); results.push(r0);
        // 配額休眠時，醫療等不符合小模型白名單的任務會被安全地重新排隊；不要因此阻斷後續可走免費小模型的任務。
        if (!r0.ok && /QUOTA_SLEEP/.test(String(r0.error))) continue;
        if (!r0.ok && /429|rate|BUDGET/i.test(String(r0.error))) { budgetStop = /BUDGET/.test(String(r0.error)); break; }
      } // 依序執行；遇到 Groq 限流或時間預算用完就停（被中斷的任務退回 queued）
      if (!budgetStop && DL - Date.now() > 30000) newBooks = await ensureBooks().catch(() => 0);
      };
      if (bgMode) {
        RT.waitUntil(work().then(() => console.log("FLOOR_BG_CYCLE_DONE", JSON.stringify({ done: results.filter((x) => x.ok).length, elapsed_ms: Date.now() - T0, results: results.map((x) => ({ id: x.id, ok: x.ok, error: x.error || null })) }))).catch((e) => console.error("FLOOR_BG_CYCLE_FAILED", String((e as any)?.message || e))));
        return out({ ok: true, background: true, accepted: q.map((t: any) => t.id), done: null, rate_limited: false, elapsed_ms: Date.now() - T0 });
      }
      await work();
      const rl = results.some((x: any) => !x.ok && /429|LLM_FAILED/.test(String(x.error)));
      return out({ ok: true, done: results.filter((x) => x.ok).length, rate_limited: rl, budget_stop: budgetStop, elapsed_ms: Date.now() - T0, deferred: q.length - results.length, new_books: newBooks, results });
    }
    return out({ error: "unknown action" }, 400);
  } catch (e) { return out({ error: String((e as any)?.message || e).slice(0, 300) }, 500); }
}
