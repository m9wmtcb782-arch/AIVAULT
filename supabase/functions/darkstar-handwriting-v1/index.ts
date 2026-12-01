import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SERVICE = "darkstar-handwriting-v1";
const VERSION = "1.0.0";
const cors = {
  "Access-Control-Allow-Origin": "https://m9wmtcb782-arch.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS, GET",
  "Vary": "Origin",
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
  });
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const boundedNumber = (v: unknown, fallback: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// Only SVG path commands and numeric coordinates are accepted.
// No markup, attributes, URLs, event handlers, or executable content.
function safePath(value: unknown): string | null {
  if (typeof value !== "string" || value.length < 2 || value.length > 12000) return null;
  const d = value.trim();
  if (!/[Mm]/.test(d)) return null;
  if (!/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\-\s]+$/.test(d)) return null;
  if (/<|>|&|:|;|\\|\/\//.test(d)) return null;
  return d;
}

function normalizeStroke(value: unknown, index: number) {
  if (!isObject(value)) return null;
  const d = safePath(value.d);
  if (!d) return null;
  const color = typeof value.color === "string" && /^#[0-9a-fA-F]{6}$/.test(value.color)
    ? value.color : "#f4f0dc";
  const group = typeof value.group === "string"
    ? value.group.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) : "answer";
  return {
    id: typeof value.id === "string" ? value.id.slice(0, 80) : "stroke-" + index,
    d,
    x: boundedNumber(value.x, 0, -10000, 10000),
    y: boundedNumber(value.y, 0, -10000, 10000),
    scale: boundedNumber(value.scale, 1, 0.05, 20),
    strokeWidth: boundedNumber(value.strokeWidth, 4.5, 0.5, 24),
    color,
    duration: Math.round(boundedNumber(value.duration, 260, 30, 10000)),
    delay: Math.round(boundedNumber(value.delay, 0, 0, 120000)),
    group,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.headers.get("origin") && req.headers.get("origin") !== "https://m9wmtcb782-arch.github.io") {
    return json({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403);
  }
  if (req.method === "GET") {
    return json({
      success: true, service: SERVICE, version: VERSION, status: "online",
      auth: "Supabase user JWT required",
      capabilities: ["validate_strokes", "normalize_layout", "append", "preserve", "erase_command"],
      ai_generation: false,
      database_access: false,
      paid_api_calls: false,
    });
  }
  if (req.method !== "POST") return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);

  let body: unknown;
  try { body = await req.json(); } catch { return json({ success: false, error: "INVALID_JSON" }, 400); }
  if (!isObject(body)) return json({ success: false, error: "INVALID_BODY" }, 400);

  const operation = typeof body.operation === "string" ? body.operation : "draw";
  if (!["draw", "append", "preserve", "erase"].includes(operation)) {
    return json({ success: false, error: "UNSUPPORTED_OPERATION" }, 400);
  }
  if (operation === "erase") {
    return json({
      success: true, service: SERVICE, version: VERSION,
      operation, command: { type: "erase", group: typeof body.group === "string" ? body.group.slice(0, 64) : null },
      note: "前端收到擦除命令後執行筆跡動畫；本 Function 不會修改或刪除資料庫。",
    });
  }
  if (operation === "preserve") {
    return json({
      success: true, service: SERVICE, version: VERSION,
      operation, command: { type: "preserve", autoErase: false },
    });
  }

  if (!Array.isArray(body.strokes) || body.strokes.length === 0) {
    return json({ success: false, error: "STROKES_REQUIRED" }, 400);
  }
  if (body.strokes.length > 1200) return json({ success: false, error: "TOO_MANY_STROKES", max: 1200 }, 413);

  const strokes = body.strokes.map(normalizeStroke);
  const invalid = strokes.map((s, i) => s ? -1 : i).filter(i => i >= 0);
  if (invalid.length) {
    return json({ success: false, error: "INVALID_STROKE_PATH", invalid_indexes: invalid.slice(0, 50) }, 422);
  }

  const viewport = isObject(body.viewport) ? {
    width: Math.round(boundedNumber(body.viewport.width, 1200, 100, 10000)),
    height: Math.round(boundedNumber(body.viewport.height, 800, 100, 10000)),
  } : { width: 1200, height: 800 };

  return json({
    success: true,
    service: SERVICE,
    version: VERSION,
    operation,
    drawing: {
      format: "svg-stroke-paths",
      viewport,
      strokes,
      stroke_count: strokes.length,
      source: "caller-provided-stroke-paths",
    },
    provenance: {
      stroke_generation_performed: false,
      ai_model_called: false,
      database_read: false,
      database_write: false,
      paid_api_called: false,
    },
    next_step: "前端將 drawing.strokes 交給 DarkStarHandwriting renderer 逐筆繪製。",
  });
});
