import { validateLegalRetrievalRequest } from "../../../modules/ai-lawyer/backend/legal-retrieval-contract.mjs";

const ALLOWED_ORIGINS = new Set(["https://m9wmtcb782-arch.github.io"]);
const MAX_BODY_BYTES = 8192;

function corsHeaders(origin: string | null) {
  const allowed = origin && ALLOWED_ORIGINS.has(origin);
  return {
    ...(allowed ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {}),
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Pragma": "no-cache",
  };
}

function reply(body: unknown, status: number, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders(origin) });
}

function bearerToken(req: Request) {
  const value = req.headers.get("authorization") || "";
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

/** Validate the supplied access token with Supabase Auth; no service-role credential is used. */
async function authenticate(req: Request) {
  const token = bearerToken(req);
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!token) return { ok: false as const, status: 401, code: "AUTH_REQUIRED" };
  if (!supabaseUrl || !anonKey) return { ok: false as const, status: 503, code: "AUTH_CONFIG_MISSING" };

  try {
    const response = await fetch(new URL("/auth/v1/user", supabaseUrl), {
      method: "GET",
      headers: { apikey: anonKey, Authorization: "Bearer " + token, Accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { ok: false as const, status: 401, code: "INVALID_SESSION" };
    const user = await response.json();
    if (!user || typeof user.id !== "string" || !user.id) {
      return { ok: false as const, status: 401, code: "INVALID_SESSION" };
    }
    return { ok: true as const, userId: user.id };
  } catch {
    return { ok: false as const, status: 503, code: "AUTH_PROVIDER_UNAVAILABLE" };
  }
}

function officialPortalUrl(query: Record<string, unknown>) {
  if (query.source_kind === "statute" && query.law_name) {
    const codes: Record<string, string> = {
      "中華民國憲法": "A0000001", "憲法": "A0000001", "憲法訴訟法": "A0030159",
      "民法": "B0000001", "刑法": "C0000001", "行政程序法": "A0030055",
      "行政訴訟法": "A0030154", "公司法": "J0080001", "勞動基準法": "N0030001",
      "著作權法": "E0040007", "個人資料保護法": "I0050021",
      "消費者保護法": "D0050001", "政府採購法": "A0030057",
    };
    const pcode = codes[String(query.law_name)];
    if (pcode) return "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=" + pcode;
  }
  if (query.source_kind === "judgment" && query.case_number) {
    return "https://judgment.judicial.gov.tw/FJUD/default.aspx?kw=" + encodeURIComponent(String(query.case_number));
  }
  if (query.source_kind === "constitutional") return "https://cons.judicial.gov.tw/";
  return "https://law.moj.gov.tw/LawQuery.aspx";
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return reply({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403, null);
  }
  if (req.method === "OPTIONS") {
    if (origin && !ALLOWED_ORIGINS.has(origin)) return reply({ success: false, error: "ORIGIN_NOT_ALLOWED" }, 403, null);
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  if (req.method !== "POST") return reply({ success: false, error: "METHOD_NOT_ALLOWED" }, 405, origin);

  // Auth before reading the body; anonymous callers cannot use this as a public proxy.
  const auth = await authenticate(req);
  if (!auth.ok) return reply({ success: false, error: auth.code }, auth.status, origin);

  const declaredLength = Number(req.headers.get("content-length") || 0);
  if (declaredLength > MAX_BODY_BYTES) return reply({ success: false, error: "PAYLOAD_TOO_LARGE" }, 413, origin);

  let raw = "";
  try { raw = await req.text(); } catch { return reply({ success: false, error: "INVALID_BODY" }, 400, origin); }
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return reply({ success: false, error: "PAYLOAD_TOO_LARGE" }, 413, origin);
  }

  let body: unknown;
  try { body = JSON.parse(raw); } catch { return reply({ success: false, error: "INVALID_JSON" }, 400, origin); }

  const checked = validateLegalRetrievalRequest(body);
  if (!checked.valid) {
    return reply({ success: false, error: checked.error.code, message: checked.error.message }, 400, origin);
  }

  // Deliberately no outbound fetch yet. Official adapter schemas, terms, and current access
  // conditions must be verified before forwarding even allowlisted terms to an external source.
  // Do not log raw body, search terms, user ID, token, or case-related data.
  return reply({
    success: false,
    status: "NOT_IMPLEMENTED",
    error: "OFFICIAL_SOURCE_ADAPTER_NOT_CONFIGURED",
    message: "登入與隱私安全閘門已通過；官方資料來源尚未接通，未執行外部查詢。",
    request_contract: checked.value.contract_version,
    source_kind: checked.value.source_kind,
    official_portal_url: officialPortalUrl(checked.value),
    retrieval_performed: false,
    authenticated: true,
    user_id: auth.userId,
  }, 501, origin);
});
