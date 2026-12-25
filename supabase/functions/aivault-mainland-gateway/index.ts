import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const TARGET = `${SUPABASE_URL}/functions/v1/ai-gateway`;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-aivault-internal, x-aivault-region, x-aivault-route",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8"
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

function stripHtml(s: string) {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeHtml(s: string) {
  return stripHtml(s)
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

async function baiduSearch(query: string) {
  const url = `https://www.baidu.com/s?wd=${encodeURIComponent(query)}&ie=utf-8`;
  const r = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140 Safari/537.36",
      "Accept-Language": "zh-CN,zh;q=0.9"
    }
  });
  if (!r.ok) throw new Error(`BAIDU_HTTP_${r.status}`);
  const html = await r.text();

  const results: { title: string; url: string; snippet: string }[] = [];
  const re = /<h3[^>]*class=["'][^"']*t[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h3>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && results.length < 8) {
    const title = decodeHtml(m[2]);
    const href = m[1];
    if (!title || !href) continue;
    const start = m.index;
    const nearby = html.slice(start, Math.min(html.length, start + 5000));
    const snippetMatch = nearby.match(/<span[^>]*class=["'][^"']*(?:content-right|c-color|c-font-normal)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const snippet = snippetMatch ? decodeHtml(snippetMatch[1]) : "";
    results.push({ title, url: href, snippet });
  }

  return { query, source: "Baidu", url, results };
}

function extractMessage(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const b = body as Record<string, unknown>;
  for (const key of ["message", "owner_question", "prompt", "content", "question", "text"]) {
    if (typeof b[key] === "string" && b[key].trim()) return b[key].trim();
  }
  return "";
}

function wantsSearch(text: string) {
  return /(搜尋|搜索|百度|查一下|查詢|上網找|網路搜尋|網上搜尋|最新消息|幫我找|帮我找|web\s*search|search the web)/i.test(text);
}

function cleanSearchQuery(text: string) {
  return text
    .replace(/^(請|请)?(幫我|帮我)?(搜尋|搜索|百度搜尋|百度搜索|查一下|查詢|上網找|網路搜尋|網上搜尋|幫我找|帮我找)[:：\s]*/i, "")
    .trim() || text.trim();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  try {
    const incoming = new Headers(req.headers);
    incoming.set("x-aivault-region", "MAINLAND");
    incoming.set("x-aivault-route", "aivault-mainland-gateway");

    if (req.method === "POST") {
      const raw = await req.text();
      let body: unknown = null;
      try { body = JSON.parse(raw); } catch {}
      const userMessage = extractMessage(body);

      if (userMessage && wantsSearch(userMessage)) {
        try {
          const result = await baiduSearch(cleanSearchQuery(userMessage));
          return json({
            success: true,
            mainland: true,
            route: "BAIDU",
            search: result,
            answer: result.results.length
              ? `已透過百度搜尋「${result.query}」，找到 ${result.results.length} 筆結果。`
              : `已透過百度搜尋「${result.query}」，但目前沒有解析到結果。`
          });
        } catch (e) {
          return json({
            success: false,
            mainland: true,
            route: "BAIDU",
            error: "BAIDU_SEARCH_FAILED",
            message: e instanceof Error ? e.message : String(e),
            fallback_url: `https://www.baidu.com/s?wd=${encodeURIComponent(cleanSearchQuery(userMessage))}`
          }, 502);
        }
      }

      const r = await fetch(TARGET, { method: req.method, headers: incoming, body: raw });
      return new Response(await r.text(), { status: r.status, headers: cors });
    }

    const u = new URL(req.url);
    if (u.searchParams.get("health") === "1") {
      return json({ success: true, mainland: true, gateway: "aivault-mainland-gateway", baidu_search: true, target: TARGET });
    }

    const r = await fetch(`${TARGET}${u.search}`, { method: "GET", headers: incoming });
    return new Response(await r.text(), { status: r.status, headers: cors });
  } catch (e) {
    return json({
      success: false,
      mainland: true,
      error: "MAINLAND_GATEWAY_RELAY_FAILED",
      message: e instanceof Error ? e.message : String(e)
    }, 502);
  }
});
