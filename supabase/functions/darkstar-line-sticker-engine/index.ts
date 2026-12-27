import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.49.1";

const VERSION = "darkstar-line-sticker-engine-v1.2.0";
const BUCKET = "aivault-line-stickers";
const MAX_FRAME_BYTES = 1_000_000;
const MAX_OUTPUT_BYTES = 1_000_000;
const PNG_SIGNATURE = new Uint8Array([137,80,78,71,13,10,26,10]);
const URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const db = createClient(URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });

const CORS = {
  "Access-Control-Allow-Origin": "https://m9wmtcb782-arch.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: CORS });
}
function str(v: unknown) { return typeof v === "string" ? v.trim() : ""; }
function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function concat(parts: Uint8Array[]) {
  const size = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}
function u32(n: number) {
  return new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
}
function readU32(b: Uint8Array, i: number) {
  return (((b[i] << 24) >>> 0) + (b[i+1] << 16) + (b[i+2] << 8) + b[i+3]) >>> 0;
}
function crc32(bytes: Uint8Array) {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type: string, data: Uint8Array) {
  const name = new TextEncoder().encode(type);
  return concat([u32(data.length), name, data, u32(crc32(concat([name, data])))]);
}
function eq(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i=0;i<a.length;i++) if (a[i] !== b[i]) return false;
  return true;
}
type PngFrame = {
  width: number; height: number; ihdr: Uint8Array; hasAlpha: boolean;
  before: Array<{type:string;data:Uint8Array}>;
  idat: Uint8Array[];
};
function parsePng(bytes: Uint8Array): PngFrame {
  if (bytes.length < 57 || !eq(bytes.slice(0,8), PNG_SIGNATURE)) throw new Error("INVALID_PNG_SIGNATURE");
  let offset = 8;
  let ihdr: Uint8Array | null = null;
  let width = 0, height = 0, colorType = -1, sawIdat = false, sawIend = false;
  const before: Array<{type:string;data:Uint8Array}> = [];
  const idat: Uint8Array[] = [];
  while (offset + 12 <= bytes.length) {
    const length = readU32(bytes, offset);
    if (length > 16_000_000 || offset + 12 + length > bytes.length) throw new Error("INVALID_PNG_CHUNK_LENGTH");
    const type = new TextDecoder().decode(bytes.slice(offset+4, offset+8));
    const data = bytes.slice(offset+8, offset+8+length);
    const storedCrc = readU32(bytes, offset+8+length);
    const calculatedCrc = crc32(bytes.slice(offset+4, offset+8+length));
    if (storedCrc !== calculatedCrc) throw new Error("PNG_CRC_MISMATCH");
    if (type === "IHDR") {
      if (offset !== 8 || ihdr || length !== 13) throw new Error("INVALID_PNG_IHDR");
      ihdr = data;
      width = readU32(data,0); height = readU32(data,4); colorType = data[9];
      if (!width || !height) throw new Error("INVALID_PNG_DIMENSIONS");
      if (data[10] !== 0 || data[11] !== 0 || data[12] > 1) throw new Error("UNSUPPORTED_PNG_ENCODING");
      const legalDepths: Record<number,number[]> = {0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
      if (!legalDepths[colorType]?.includes(data[8])) throw new Error("UNSUPPORTED_PNG_COLOR_FORMAT");
    } else if (type === "IDAT") {
      sawIdat = true; idat.push(data);
    } else if (type === "IEND") {
      sawIend = true; break;
    } else if (!sawIdat && type !== "acTL" && type !== "fcTL" && type !== "fdAT") {
      before.push({type,data});
    }
    offset += 12 + length;
  }
  if (!ihdr || !sawIdat || !idat.length || !sawIend) throw new Error("INCOMPLETE_PNG");
  const hasAlpha = colorType === 4 || colorType === 6 ||
    (colorType === 3 && before.some((item) => item.type === "tRNS"));
  return {width,height,ihdr,hasAlpha,before,idat};
}
function makeFrameControl(sequence: number, width: number, height: number, delayMs: number) {
  const data = new Uint8Array(26);
  data.set(u32(sequence),0); data.set(u32(width),4); data.set(u32(height),8);
  data.set(u32(0),12); data.set(u32(0),16);
  const gcd = (a:number,b:number):number => b ? gcd(b,a%b) : a;
  const d = gcd(delayMs,1000);
  const numerator = delayMs/d, denominator = 1000/d;
  data[20]=(numerator>>>8)&255; data[21]=numerator&255;
  data[22]=(denominator>>>8)&255; data[23]=denominator&255;
  data[24]=0; data[25]=0;
  return data;
}
function buildApng(frames: Uint8Array[], delayMs: number, loops: number) {
  const parsed = frames.map(parsePng);
  const first = parsed[0];
  const paletteSignature = (f: PngFrame) => f.before
    .filter((item) => item.type === "PLTE" || item.type === "tRNS")
    .map((item) => item.type + ":" + Array.from(item.data).join(","))
    .join("|");
  for (const f of parsed) {
    if (!f.hasAlpha) throw new Error("TRANSPARENT_PNG_REQUIRED_FOR_LINE_STICKERS");
    if (f.ihdr[9] !== 6 || f.ihdr[8] !== 8) throw new Error("RGBA_8BIT_PNG_REQUIRED_FOR_LINE_RGB_ALPHA");
    if (f.width > 320 || f.height > 270 || (f.width < 270 && f.height < 270)) throw new Error("LINE_DIMENSIONS_EXCEEDED_OR_SHORT_SIDE_RULE");
    if (f.width !== first.width || f.height !== first.height || !eq(f.ihdr, first.ihdr) ||
      paletteSignature(f) !== paletteSignature(first)) {
      throw new Error("FRAME_DIMENSIONS_OR_PNG_COLOR_FORMAT_MISMATCH");
    }
  }
  const parts: Uint8Array[] = [PNG_SIGNATURE, pngChunk("IHDR",first.ihdr)];
  for (const item of first.before) parts.push(pngChunk(item.type,item.data));
  const actl = concat([u32(frames.length),u32(loops)]);
  parts.push(pngChunk("acTL",actl));
  let sequence = 0;
  for (let i=0;i<parsed.length;i++) {
    const f=parsed[i];
    parts.push(pngChunk("fcTL",makeFrameControl(sequence++,f.width,f.height,delayMs)));
    if (i===0) {
      for (const data of f.idat) parts.push(pngChunk("IDAT",data));
    } else {
      for (const data of f.idat) parts.push(pngChunk("fdAT",concat([u32(sequence++),data])));
    }
  }
  parts.push(pngChunk("IEND",new Uint8Array()));
  return concat(parts);
}
function decodeBase64(value: string) {
  const raw = value.replace(/^data:image\/png;base64,/i,"").replace(/\s/g,"");
  if (!raw || raw.length > 1_400_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error("INVALID_BASE64_PNG");
  const binary = atob(raw);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function ensureBucket() {
  const { data, error } = await db.storage.getBucket(BUCKET);
  if (data && !error) return;
  const created = await db.storage.createBucket(BUCKET, {
    public: false, fileSizeLimit: MAX_FRAME_BYTES, allowedMimeTypes: ["image/png","image/apng"]
  });
  if (created.error && !/already exists|duplicate/i.test(created.error.message)) {
    throw new Error("STICKER_BUCKET_UNAVAILABLE: " + created.error.message);
  }
}
async function requireUser(req: Request) {
  const header = req.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\s+/i,"").trim();
  if (!token) throw new Error("AUTH_REQUIRED");
  const { data, error } = await db.auth.getUser(token);
  if (error || !data.user) throw new Error("AUTH_INVALID");
  return data.user;
}
async function ownedJob(jobId: string, ownerId: string) {
  const {data,error}=await db.from("aivault_sticker_jobs").select("*").eq("id",jobId).eq("owner_id",ownerId).maybeSingle();
  if(error) throw new Error("JOB_LOOKUP_FAILED: "+error.message);
  if(!data) throw new Error("JOB_NOT_FOUND");
  return data;
}

const STICKER_CONCEPTS = [
  ["早安", "cheerfully waking up and waving hello"],
  ["收到", "nodding clearly to confirm a message"],
  ["謝謝", "bowing politely with a warm smile"],
  ["辛苦了", "offering an encouraging thumbs-up"],
  ["哈哈", "laughing joyfully with bouncing shoulders"],
  ["笑死", "laughing hard and wiping happy tears"],
  ["加油", "raising both fists with energetic encouragement"],
  ["晚安", "sleepily waving and closing eyes"],
  ["等等", "holding one palm up to ask for a moment"],
  ["出發", "leaning forward eagerly and pointing ahead"],
  ["驚訝", "eyes widening and mouth opening in surprise"],
  ["害羞", "blushing and looking down shyly"],
  ["生氣", "crossing arms with a comically angry expression"],
  ["哭哭", "tearing up with a dramatic cute pout"],
  ["抱歉", "scratching head apologetically and bowing"],
  ["沒問題", "giving a confident OK gesture"],
  ["我懂", "tapping temple and nodding thoughtfully"],
  ["真的假的", "leaning closer with a disbelieving expression"],
  ["好期待", "clasping hands and bouncing excitedly"],
  ["忙碌中", "typing quickly with focused determination"],
  ["放空", "staring blankly and blinking slowly"],
  ["愛你", "forming a heart with both hands"],
  ["掰掰", "waving both hands goodbye"],
  ["太棒了", "celebrating with a joyful little jump"]
] as const;

function isValidLineTiming(frameCount: number, delayMs: number, loops: number) {
  if (!Number.isInteger(frameCount) || frameCount < 5 || frameCount > 20 ||
      !Number.isInteger(delayMs) || delayMs < 20 || delayMs > 1000 ||
      !Number.isInteger(loops) || loops < 1 || loops > 4) return false;
  const playbackMs = frameCount * delayMs;
  return [1000, 2000, 3000, 4000].includes(playbackMs) && playbackMs * loops <= 4000;
}

function buildStickerPrompt(character: Record<string,unknown>, style: string, label: string, action: string) {
  const identity = str(character.identity || character.description || character.appearance).slice(0,1800);
  const palette = str(character.palette).slice(0,300);
  const accessories = str(character.accessories).slice(0,500);
  return [
    "Create one original LINE animated sticker frame for the same recurring character.",
    "CHARACTER IDENTITY LOCK: " + (identity || "Use the exact character identity defined by the project profile; do not invent a different character."),
    "VISUAL STYLE LOCK: " + (style || "clean polished cute 2D sticker illustration, consistent line weight, expressive readable silhouette"),
    palette ? "COLOR PALETTE LOCK: " + palette : "",
    accessories ? "ACCESSORY LOCK: " + accessories : "",
    "STICKER TEXT/INTENT: " + label + ".",
    "POSE AND EMOTION: " + action + ".",
    "Output requirements: isolated single character, transparent background, centered composition, crisp clean edges, no watermark, no extra characters, no border, no scene background, no accidental text, preserve identical face/body proportions and signature details across all stickers.",
    "Animation continuity: this is a keyframe for a short seamless 8-frame animation; keep the character's scale, camera angle, lighting and design consistent."
  ].filter(Boolean).join("\n");
}

async function handle(req: Request, userId: string, body: Record<string,unknown>) {
  const action=str(body.action);
  if(action==="health") return json({
    success:true, service:"darkstar-line-sticker-engine", version:VERSION,
    status:"READY_FOR_PACK_PLANNING_AND_FRAME_ASSEMBLY", pack_planner:true, apng_encoder:true, transparent_png_required:true, private_storage:true,
    line_profile:{min_frames:5,max_frames:20,max_width:320,max_height:270,max_animation_seconds:4,max_file_bytes:MAX_OUTPUT_BYTES},
    image_generation:{status:"BLOCKED_ZERO_SPEND", reason:"既有 dark-star-image-generation 目前有零支出保護，尚無經核實免費的圖像生成上游；本引擎不會繞過限制或呼叫付費 API。"}
  });
  await ensureBucket();
  if(action==="create_project"){
    const name=str(body.name).slice(0,100);
    if(!name) return json({success:false,error:"PROJECT_NAME_REQUIRED"},400);
    const {data,error}=await db.from("aivault_sticker_projects").insert({
      owner_id:userId,name,style_prompt:str(body.style_prompt).slice(0,4000),
      character_profile:isObj(body.character_profile)?body.character_profile:{}
    }).select("*").single();
    if(error) return json({success:false,error:"PROJECT_CREATE_FAILED",detail:error.message},500);
    return json({success:true,project:data});
  }

  if(action==="create_pack"){
    const count=Number(body.sticker_count ?? 8);
    if(![8,16,24].includes(count)) return json({success:false,error:"STICKER_COUNT_MUST_BE_8_16_OR_24"},400);
    const projectId=str(body.project_id);
    let character:Record<string,unknown> = isObj(body.character_profile)?body.character_profile:{};
    let style=str(body.style_prompt);
    if(projectId){
      const {data,error}=await db.from("aivault_sticker_projects").select("id,style_prompt,character_profile").eq("id",projectId).eq("owner_id",userId).maybeSingle();
      if(error||!data) return json({success:false,error:"PROJECT_NOT_FOUND"},404);
      character=isObj(data.character_profile)?data.character_profile:character;
      style=style||data.style_prompt||"";
    }
    const frameCount=Number(body.frame_count ?? 8), delay=Number(body.frame_delay_ms ?? 125), loops=Number(body.loop_count ?? 2);
    if(!Number.isInteger(frameCount)||frameCount<5||frameCount>20) return json({success:false,error:"FRAME_COUNT_MUST_BE_5_TO_20"},400);
    if(!isValidLineTiming(frameCount,delay,loops)) return json({success:false,error:"ANIMATION_DURATION_MUST_BE_1_TO_4_SECONDS_WITH_TOTAL_LOOPS_WITHIN_4_SECONDS"},400);
    const packId=crypto.randomUUID();
    const concepts=STICKER_CONCEPTS.slice(0,count);
    const rows=concepts.map(([label,action],index)=>({
      owner_id:userId,project_id:projectId||null,title:label,
      prompt:buildStickerPrompt(character,style,label,action),
      frame_count:frameCount,width:320,height:270,frame_delay_ms:delay,loop_count:loops,
      status:"draft",
      metadata:{pack_id:packId,pack_index:index+1,pack_size:count,label,action,character_profile:character,style_prompt:style,frame_generation_status:"NOT_CONNECTED_ZERO_SPEND"}
    }));
    const {data,error}=await db.from("aivault_sticker_jobs").insert(rows).select("id,title,status,frame_count,width,height,metadata");
    if(error) return json({success:false,error:"PACK_CREATE_FAILED",detail:error.message},500);
    return json({success:true,pack_id:packId,sticker_count:data?.length||0,pack_status:"PROMPTS_READY_FRAMES_NOT_GENERATED",jobs:data||[],next_step:"Connect a verified zero-cost image-generation runtime, generate consistent PNG keyframes, upload frames, then render each APNG."});
  }
  if(action==="create_job"){
    const frameCount=Number(body.frame_count ?? 8);
    const width=Number(body.width ?? 320), height=Number(body.height ?? 270);
    const delay=Number(body.frame_delay_ms ?? 125), loops=Number(body.loop_count ?? 2);
    if(!Number.isInteger(frameCount)||frameCount<5||frameCount>20) return json({success:false,error:"FRAME_COUNT_MUST_BE_5_TO_20"},400);
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>320||height>270||(width<270&&height<270)) return json({success:false,error:"LINE_DIMENSIONS_EXCEEDED_OR_SHORT_SIDE_RULE"},400);
    if(!isValidLineTiming(frameCount,delay,loops)) return json({success:false,error:"ANIMATION_DURATION_MUST_BE_1_TO_4_SECONDS_WITH_TOTAL_LOOPS_WITHIN_4_SECONDS"},400);
    const projectId=str(body.project_id);
    if(projectId){
      const {data,error}=await db.from("aivault_sticker_projects").select("id").eq("id",projectId).eq("owner_id",userId).maybeSingle();
      if(error||!data) return json({success:false,error:"PROJECT_NOT_FOUND"},404);
    }
    const prompt=str(body.prompt);
    if(!prompt||prompt.length>12000) return json({success:false,error:"PROMPT_REQUIRED_OR_TOO_LONG"},400);
    const {data,error}=await db.from("aivault_sticker_jobs").insert({
      owner_id:userId,project_id:projectId||null,title:str(body.title).slice(0,120)||"Untitled sticker",
      prompt,frame_count:frameCount,width,height,frame_delay_ms:delay,loop_count:loops,status:"draft",
      metadata:isObj(body.metadata)?body.metadata:{}
    }).select("*").single();
    if(error) return json({success:false,error:"JOB_CREATE_FAILED",detail:error.message},500);
    return json({success:true,job:data,required_frames:frameCount});
  }
  if(action==="upload_frame"){
    const jobId=str(body.job_id), index=Number(body.frame_index);
    if(!jobId||!Number.isInteger(index)||index<0) return json({success:false,error:"JOB_AND_FRAME_INDEX_REQUIRED"},400);
    const job=await ownedJob(jobId,userId);
    if(index>=job.frame_count) return json({success:false,error:"FRAME_INDEX_OUT_OF_RANGE"},400);
    const bytes=decodeBase64(str(body.png_base64));
    if(bytes.length>=MAX_FRAME_BYTES) return json({success:false,error:"FRAME_EXCEEDS_1MB"},413);
    const png=parsePng(bytes);
    if(png.ihdr[9]!==6||png.ihdr[8]!==8) return json({success:false,error:"RGBA_8BIT_PNG_REQUIRED_FOR_LINE_RGB_ALPHA"},400);
    if(png.width!==job.width||png.height!==job.height) return json({success:false,error:"FRAME_DIMENSIONS_MISMATCH"},400);
    const path=userId+"/"+jobId+"/frame-"+String(index).padStart(2,"0")+".png";
    const {error:uploadError}=await db.storage.from(BUCKET).upload(path,bytes,{contentType:"image/png",upsert:true});
    if(uploadError) return json({success:false,error:"FRAME_UPLOAD_FAILED",detail:uploadError.message},500);
    const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
    const {error:rowError}=await db.from("aivault_sticker_frames").upsert({
      owner_id:userId,job_id:jobId,frame_index:index,storage_path:path,width:png.width,height:png.height,sha256:digest
    },{onConflict:"job_id,frame_index"});
    if(rowError) return json({success:false,error:"FRAME_RECORD_FAILED",detail:rowError.message},500);
    const {count}=await db.from("aivault_sticker_frames").select("id",{count:"exact",head:true}).eq("job_id",jobId).eq("owner_id",userId);
    const ready=(count||0)>=job.frame_count;
    await db.from("aivault_sticker_jobs").update({status:ready?"ready_to_render":"collecting_frames",updated_at:new Date().toISOString()}).eq("id",jobId).eq("owner_id",userId);
    return json({success:true,frame_index:index,uploaded_frames:count||0,required_frames:job.frame_count,ready_to_render:ready});
  }
  if(action==="render"){
    const jobId=str(body.job_id);
    if(!jobId) return json({success:false,error:"JOB_ID_REQUIRED"},400);
    const job=await ownedJob(jobId,userId);
    const {data:rows,error:rowsError}=await db.from("aivault_sticker_frames").select("*").eq("job_id",jobId).eq("owner_id",userId).order("frame_index");
    if(rowsError) return json({success:false,error:"FRAME_LIST_FAILED"},500);
    if(!rows||rows.length!==job.frame_count||rows.some((r:any,i:number)=>r.frame_index!==i)) return json({success:false,error:"FRAME_SET_INCOMPLETE",uploaded_frames:rows?.length||0,required_frames:job.frame_count},409);
    await db.from("aivault_sticker_jobs").update({status:"rendering",updated_at:new Date().toISOString()}).eq("id",jobId).eq("owner_id",userId);
    try{
      const frameBytes:Uint8Array[]=[];
      for(const row of rows){
        const {data,error}=await db.storage.from(BUCKET).download(row.storage_path);
        if(error||!data) throw new Error("FRAME_DOWNLOAD_FAILED");
        frameBytes.push(new Uint8Array(await data.arrayBuffer()));
      }
      if(!isValidLineTiming(job.frame_count,job.frame_delay_ms,job.loop_count)) throw new Error("LINE_ANIMATION_TIMING_INVALID");
      const apng=buildApng(frameBytes,job.frame_delay_ms,job.loop_count);
      if(apng.length>=MAX_OUTPUT_BYTES) throw new Error("APNG_EXCEEDS_LINE_1MB_LIMIT");
      const path=userId+"/"+jobId+"/sticker.apng";
      const {error:uploadError}=await db.storage.from(BUCKET).upload(path,apng,{contentType:"image/apng",upsert:true});
      if(uploadError) throw new Error("APNG_UPLOAD_FAILED: "+uploadError.message);
      const {data:signed,error:signedError}=await db.storage.from(BUCKET).createSignedUrl(path,3600);
      if(signedError||!signed?.signedUrl) throw new Error("SIGNED_URL_FAILED");
      const validation={format:"APNG",frame_count:rows.length,width:job.width,height:job.height,frame_delay_ms:job.frame_delay_ms,loop_count:job.loop_count,file_size_bytes:apng.length,under_1mb:true,dimension_limit_pass:true,duration_limit_pass:true};
      await db.from("aivault_sticker_jobs").update({status:"completed",output_path:path,output_bytes:apng.length,validation,error_code:null,updated_at:new Date().toISOString()}).eq("id",jobId).eq("owner_id",userId);
      return json({success:true,job_id:jobId,status:"completed",format:"APNG",file_size_bytes:apng.length,validation,download_url:signed.signedUrl,expires_in_seconds:3600});
    }catch(e){
      const message=e instanceof Error?e.message:String(e);
      await db.from("aivault_sticker_jobs").update({status:"failed",error_code:message.slice(0,180),updated_at:new Date().toISOString()}).eq("id",jobId).eq("owner_id",userId);
      return json({success:false,error:message},422);
    }
  }
  if(action==="get_job"){
    const jobId=str(body.job_id);
    if(!jobId) return json({success:false,error:"JOB_ID_REQUIRED"},400);
    const job=await ownedJob(jobId,userId);
    const {data:frames,error}=await db.from("aivault_sticker_frames").select("frame_index,width,height,sha256,created_at").eq("job_id",jobId).eq("owner_id",userId).order("frame_index");
    if(error) return json({success:false,error:"FRAME_LIST_FAILED"},500);
    let downloadUrl:string|null=null;
    if(job.output_path){
      const {data}=await db.storage.from(BUCKET).createSignedUrl(job.output_path,3600);
      downloadUrl=data?.signedUrl||null;
    }
    return json({success:true,job,frames:frames||[],download_url:downloadUrl});
  }
  return json({success:false,error:"UNKNOWN_ACTION"},400);
}
Deno.serve(async (req: Request) => {
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers:CORS});
  if(req.method!=="POST") return json({success:false,error:"POST_REQUIRED"},405);
  if(!URL||!SERVICE_KEY) return json({success:false,error:"BACKEND_ENV_MISSING"},503);
  try{
    const user=await requireUser(req);
    const body=await req.json();
    if(!isObj(body)) return json({success:false,error:"INVALID_JSON_OBJECT"},400);
    return await handle(req,user.id,body);
  }catch(e){
    const message=e instanceof Error?e.message:String(e);
    const status=message==="AUTH_REQUIRED"||message==="AUTH_INVALID"?401:500;
    return json({success:false,error:message},status);
  }
});
