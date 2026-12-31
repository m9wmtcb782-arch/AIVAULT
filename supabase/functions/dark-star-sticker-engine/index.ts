import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const VERSION = "1.0.0";
const MAX_BODY_BYTES = 18_000_000;
const MAX_PROMPT = 4000;
const MAX_FRAMES = 20;
const MAX_TOTAL_MS = 4000;
const BUCKET = "aivault-files";
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "").replace(/\/$/, "");
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const INTERNAL_SECRET =
  Deno.env.get("AIVAULT_INTERNAL_SECRET") ||
  Deno.env.get("GATEWAY_INTERNAL_SECRET") ||
  Deno.env.get("COMPUTE_COORDINATOR_SECRET") ||
  "";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-aivault-internal",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}
function fail(code: string, message: string, status = 400) {
  return json({ ok: false, error: { code, message }, version: VERSION }, status);
}
function u16(n: number) {
  return new Uint8Array([(n >>> 8) & 255, n & 255]);
}
function u32(n: number) {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}
function concat(parts: Uint8Array[]) {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const p of parts) { out.set(p, offset); offset += p.length; }
  return out;
}
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function ascii(s: string) { return new TextEncoder().encode(s); }
function chunk(type: string, data: Uint8Array) {
  const t = ascii(type);
  return concat([u32(data.length), t, data, u32(crc32(concat([t, data])))]);
}
function readU32(b: Uint8Array, i: number) {
  return (((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0);
}
function pngSignatureOk(b: Uint8Array) {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  return b.length >= 33 && sig.every((v, i) => b[i] === v);
}
type PngFrame = {
  bytes: Uint8Array; width: number; height: number; ihdr: Uint8Array;
  ancillary: Uint8Array[]; idat: Uint8Array[];
};
function parsePng(input: string): PngFrame {
  const clean = input.replace(/^data:image\/png;base64,/i, "").replace(/\s/g, "");
  if (!clean || clean.length > 5_000_000) throw new Error("每張 PNG 必須有資料且 base64 不得超過 5 MB");
  const binary = atob(clean);
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  if (!pngSignatureOk(bytes)) throw new Error("影格不是有效 PNG");
  let pos = 8, ihdr: Uint8Array | null = null, seenIdat = false;
  const ancillary: Uint8Array[] = [], idat: Uint8Array[] = [];
  let ended = false;
  while (pos + 12 <= bytes.length) {
    const len = readU32(bytes, pos);
    if (len > bytes.length - pos - 12) throw new Error("PNG chunk 長度超出檔案範圍");
    const type = new TextDecoder().decode(bytes.subarray(pos + 4, pos + 8));
    const data = bytes.slice(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      if (ihdr || len !== 13) throw new Error("PNG IHDR 無效");
      ihdr = data;
    } else if (type === "IDAT") {
      seenIdat = true;
      idat.push(data);
    } else if (type === "IEND") {
      ended = true;
      break;
    } else if (type !== "acTL" && type !== "fcTL" && type !== "fdAT" && type !== "PLTE" && type[0] === type[0].toUpperCase()) {
      // Unknown critical chunks are rejected; APNG control chunks are not accepted as input frames.
      throw new Error("PNG 含有不支援的 critical chunk: " + type);
    } else if (type !== "PLTE" && !seenIdat) {
      ancillary.push(chunk(type, data));
    }
    pos += len + 12;
  }
  if (!ihdr || !idat.length || !ended) throw new Error("PNG 缺少 IHDR、IDAT 或 IEND");
  const width = readU32(ihdr, 0), height = readU32(ihdr, 4);
  const bitDepth = ihdr[8], colorType = ihdr[9], interlace = ihdr[12];
  if (width < 1 || width > 320 || height < 1 || height > 270) throw new Error("貼圖尺寸必須不超過 320 × 270 px");
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 4) || interlace !== 0) {
    throw new Error("影格必須是 8-bit、含 alpha 通道的非交錯 PNG（color type 4 或 6）");
  }
  return { bytes, width, height, ihdr, ancillary, idat };
}
function makeFrameControl(seq: number, w: number, h: number, delay: number) {
  return concat([u32(seq), u32(w), u32(h), u32(0), u32(0), u16(delay), u16(1000), new Uint8Array([0, 0])]);
}
function encodeApng(frames: PngFrame[], delayMs: number, plays: number) {
  const first = frames[0];
  const chunks: Uint8Array[] = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", first.ihdr),
    ...first.ancillary,
    chunk("acTL", concat([u32(frames.length), u32(plays)])),
  ];
  let seq = 0;
  frames.forEach((frame, index) => {
    chunks.push(chunk("fcTL", makeFrameControl(seq++, first.width, first.height, delayMs)));
    if (index === 0) {
      for (const data of frame.idat) chunks.push(chunk("IDAT", data));
    } else {
      for (const data of frame.idat) chunks.push(chunk("fdAT", concat([u32(seq++), data])));
    }
  });
  chunks.push(chunk("IEND", new Uint8Array()));
  return concat(chunks);
}
function b64(bytes: Uint8Array) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
function safeText(v: unknown, max: number) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}
function buildPlan(body: any) {
  const character = safeText(body.character, MAX_PROMPT);
  const style = safeText(body.style, 500) || "清晰、可愛、適合通訊軟體貼圖的原創插畫";
  const count = Number(body.sticker_count ?? 8);
  const frameCount = Number(body.frames_per_sticker ?? 8);
  const duration = Number(body.frame_duration_ms ?? 120);
  const emotions = Array.isArray(body.emotions) ? body.emotions.map((x: unknown) => safeText(x, 40)).filter(Boolean) : [];
  if (!character) throw new Error("character 必填，請描述角色外觀以維持一致性");
  if (![8, 16, 24].includes(count)) throw new Error("sticker_count 只接受 8、16 或 24");
  if (!Number.isInteger(frameCount) || frameCount < 5 || frameCount > 20) throw new Error("frames_per_sticker 必須介於 5 到 20");
  if (!Number.isInteger(duration) || duration < 50 || duration * frameCount > MAX_TOTAL_MS) throw new Error("單張動畫總長不得超過 4 秒，且每格至少 50 ms");
  const defaults = ["開心","大笑","生氣","哭泣","驚訝","害羞","感謝","晚安","加油","收到","疑惑","抱歉","讚","歡迎","等等","再見","辛苦了","愛你","無奈","睡著","鼓掌","拒絕","出發","OK"];
  const selected = (emotions.length ? emotions : defaults).slice(0, count);
  while (selected.length < count) selected.push(defaults[selected.length % defaults.length]);
  const stickers = selected.map((emotion: string, i: number) => {
    const caption = safeText((body.captions || {})[emotion], 20);
    const motion = ({
      "開心":"身體輕快上下彈動，眼睛彎起，雙手微微張開",
      "大笑":"肩膀連續抖動，嘴巴張開再收合，最後回到自然姿勢",
      "生氣":"眉毛壓低、臉頰鼓起，雙手叉腰並輕微跺腳",
      "哭泣":"眼眶蓄淚、淚珠滑落，肩膀微微顫動",
      "驚訝":"眼睛睜大、嘴巴張開，身體短暫向後一縮",
      "害羞":"臉頰泛紅、視線左右移動，雙手靠近臉部",
      "感謝":"雙手合十或鞠躬，動作溫暖而清楚",
      "晚安":"緩慢眨眼、打哈欠，最後閉眼進入睡眠"
    } as Record<string,string>)[emotion] || "以清楚易懂的小幅度肢體動作表現情緒，最後回到可循環的自然姿勢";
    const framePrompts = Array.from({ length: frameCount }, (_, f) => {
      const phase = f / frameCount;
      return {
        frame: f + 1,
        phase: phase < 0.25 ? "起始姿勢" : phase < 0.5 ? "動作展開" : phase < 0.75 ? "動作高點" : "回到循環姿勢",
        prompt: [
          "製作 LINE 動態貼圖的單一動畫影格，透明背景，PNG，角色完整置中且不可裁切。",
          "角色外觀必須嚴格一致：" + character,
          "視覺風格：" + style,
          "本張情緒：" + emotion + "；動作：" + motion + "。",
          "這是第 " + (f + 1) + " / " + frameCount + " 格，階段：" + (phase < 0.25 ? "起始姿勢" : phase < 0.5 ? "動作展開" : phase < 0.75 ? "動作高點" : "回到循環姿勢") + "。",
          "保持角色比例、服裝、線條、色彩、光影與畫面位置一致；只改變必要的表情和姿勢。",
          "不得加入背景、邊框、水印、其他人物或未要求的文字。"
        ].join("\n")
      };
    });
    return {
      sticker_no: i + 1,
      emotion,
      caption: caption || emotion,
      frame_count: frameCount,
      frame_duration_ms: duration,
      total_duration_ms: frameCount * duration,
      motion,
      frame_prompts: framePrompts,
    };
  });
  return {
    ok: true,
    status: "plan_ready",
    engine: "dark-star-sticker-engine",
    version: VERSION,
    zero_spend_safe: true,
    provider_calls: 0,
    sticker_count: stickers.length,
    character_lock: character,
    output_contract: { frame_format: "PNG RGBA", sticker_format: "APNG", max_width: 320, max_height: 270, max_frames: 20, max_duration_ms: 4000 },
    stickers,
    next_action: "Submit each sticker's 5–20 transparent PNG frames to action=assemble. The engine does not call paid image providers.",
  };
}
async function storeApng(bytes: Uint8Array) {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error("Storage credentials are not configured");
  const path = "stickers/" + new Date().toISOString().slice(0, 10) + "/" + crypto.randomUUID() + ".png";
  const res = await fetch(SUPABASE_URL + "/storage/v1/object/" + BUCKET + "/" + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + SERVICE_ROLE_KEY, apikey: SERVICE_ROLE_KEY, "Content-Type": "image/apng", "x-upsert": "false" },
    body: bytes,
  });
  if (!res.ok) throw new Error("Storage upload failed: " + res.status + " " + (await res.text()).slice(0, 300));
  return { bucket: BUCKET, path };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return fail("METHOD_NOT_ALLOWED", "POST required", 405);
  if (!INTERNAL_SECRET) return fail("ENGINE_NOT_CONFIGURED", "未設定內部呼叫密鑰；引擎採 fail-closed，尚未開放呼叫。", 503);
  const supplied = req.headers.get("x-aivault-internal") || "";
  if (supplied !== INTERNAL_SECRET) return fail("UNAUTHORIZED", "Unauthorized", 401);
  try {
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) return fail("PAYLOAD_TOO_LARGE", "Request body exceeds 18 MB", 413);
    const body = JSON.parse(rawBody);
    const action = safeText(body?.action, 30);
    if (action === "health") {
      return json({ ok: true, status: "ready", engine: "dark-star-sticker-engine", version: VERSION, capabilities: ["sticker_plan", "png_frame_validation", "apng_encoding", "optional_storage"], provider_calls: 0 });
    }
    if (action === "plan") return json(buildPlan(body));
    if (action === "assemble") {
      if (!Array.isArray(body.frames) || body.frames.length < 5 || body.frames.length > MAX_FRAMES) {
        return fail("INVALID_FRAME_COUNT", "每張動態貼圖必須提供 5–20 張 PNG 影格");
      }
      const delay = Number(body.frame_duration_ms ?? 120);
      const plays = Number(body.play_count ?? 1);
      if (!Number.isInteger(delay) || delay < 50 || delay * body.frames.length > MAX_TOTAL_MS) {
        return fail("INVALID_DURATION", "動畫總長不得超過 4 秒，且每格至少 50 ms");
      }
      if (!Number.isInteger(plays) || plays < 1 || plays > 4) return fail("INVALID_PLAY_COUNT", "play_count 必須介於 1 到 4");
      const parsed = body.frames.map((f: unknown) => parsePng(typeof f === "string" ? f : ""));
      const first = parsed[0];
      for (const frame of parsed) {
        if (frame.width !== first.width || frame.height !== first.height ||
            frame.ihdr[8] !== first.ihdr[8] || frame.ihdr[9] !== first.ihdr[9]) {
          return fail("FRAME_MISMATCH", "所有影格必須具有相同尺寸、bit depth 與 alpha 色彩格式");
        }
      }
      const apng = encodeApng(parsed, delay, plays);
      const response: any = {
        ok: true,
        status: "encoded",
        engine: "dark-star-sticker-engine",
        version: VERSION,
        mime_type: "image/apng",
        filename: safeText(body.filename, 80).replace(/[^a-zA-Z0-9._-]/g, "_") || "dark-star-sticker.png",
        bytes: apng.length,
        width: first.width,
        height: first.height,
        frames: parsed.length,
        frame_duration_ms: delay,
        total_duration_ms: delay * parsed.length,
        play_count: plays,
        alpha_channel_supported: true,
        apng_base64: b64(apng),
      };
      if (body.store === true) {
        try { response.storage = await storeApng(apng); }
        catch (e) { return fail("STORAGE_FAILED", e instanceof Error ? e.message : String(e), 502); }
      }
      return json(response);
    }
    return fail("UNKNOWN_ACTION", "action must be health, plan, or assemble");
  } catch (e) {
    return fail("STICKER_ENGINE_ERROR", e instanceof Error ? e.message : String(e), 400);
  }
});
