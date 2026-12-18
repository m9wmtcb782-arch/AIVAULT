import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const ALLOWED_ORIGINS = new Set(["https://m9wmtcb782-arch.github.io"]);
const WORLD_BANK_BASE = "https://api.worldbank.org/v2";
const MAX_YEARS = 30;
const MAX_PER_PAGE = 1000;
const REQUEST_TIMEOUT_MS = 12000;
let lastRequestAt = 0;

const SOURCE_REGISTRY = [
  { id: "WORLD_BANK", agency: "World Bank", domain: ["national_accounts", "poverty", "population", "education", "health", "trade", "finance", "climate"], access: "Public REST API", endpoint: WORLD_BANK_BASE, connector_status: "ACTIVE_CONNECTOR", license_status: "VERIFY_DATASET_TERMS", notes: "Indicator API; each series has its own coverage and update schedule." },
  { id: "IMF", agency: "International Monetary Fund", domain: ["macro_economy", "fiscal", "balance_of_payments", "exchange_rates", "prices"], access: "SDMX APIs", endpoint: "https://www.imf.org/en/Data", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Dataset-specific SDMX structures and access rules must be mapped before ingestion." },
  { id: "OECD", agency: "OECD", domain: ["economy", "tax", "labor", "industry", "education", "trade"], access: "SDMX REST API", endpoint: "https://sdmx.oecd.org/public/rest/v1/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Respect dataset terms, rate limits and metadata." },
  { id: "UNSD", agency: "United Nations Statistics Division", domain: ["national_accounts", "population", "trade", "industry", "energy", "labor"], access: "UN data and SDMX services", endpoint: "https://unstats.un.org/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Source-specific APIs and dataset availability require mapping." },
  { id: "BIS", agency: "Bank for International Settlements", domain: ["banking", "credit", "debt", "exchange_rates", "financial_stability"], access: "SDMX REST API", endpoint: "https://stats.bis.org/api/v2/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Check reuse terms for each dataset." },
  { id: "EUROSTAT", agency: "Eurostat", domain: ["economy", "government_finance", "labor", "trade", "industry", "energy"], access: "Statistics REST/SDMX API", endpoint: "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Latest-version behavior and revision history must be handled explicitly." },
  { id: "SEC_EDGAR", agency: "U.S. Securities and Exchange Commission", domain: ["company_filings", "financial_statements", "xbrl"], access: "Public JSON APIs", endpoint: "https://data.sec.gov/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Follow SEC fair-access and request-rate requirements." },
  { id: "TW_DGBAS", agency: "Taiwan Directorate-General of Budget, Accounting and Statistics", domain: ["national_accounts", "prices", "labor", "government_statistics"], access: "Official statistics database/API", endpoint: "https://www.stat.gov.tw/", connector_status: "CATALOG_ONLY", license_status: "OPEN_DATA_LICENSE_REVIEW", notes: "Confirm each dataset API, license and update schedule." },
  { id: "TW_CBC", agency: "Central Bank of the Republic of China (Taiwan)", domain: ["monetary", "interest_rates", "exchange_rates", "financial_statistics"], access: "Official statistics API", endpoint: "https://www.cbc.gov.tw/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "API schema and permitted use must be checked per dataset." },
  { id: "TW_MOF", agency: "Taiwan Ministry of Finance", domain: ["tax", "government_finance", "public_debt", "customs_trade"], access: "Official statistics/open data", endpoint: "https://www.mof.gov.tw/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Distinguish aggregate statistics from protected taxpayer/exporter records." },
  { id: "TW_MOEA", agency: "Taiwan Ministry of Economic Affairs", domain: ["industry", "enterprise", "energy", "state_owned_enterprises"], access: "Official open data", endpoint: "https://www.moea.gov.tw/", connector_status: "CATALOG_ONLY", license_status: "VERIFY_DATASET_TERMS", notes: "Dataset-specific access and update frequency require verification." }
];

function json(data: unknown, status = 200, origin: string | null = null) {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info"
  });
  if (origin && ALLOWED_ORIGINS.has(origin)) headers.set("Access-Control-Allow-Origin", origin);
  return new Response(JSON.stringify(data), { status, headers });
}

function isYear(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}$/.test(value) && Number(value) >= 1960 && Number(value) <= new Date().getUTCFullYear() + 1;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json({ status: "BLOCKED", error: "ORIGIN_NOT_ALLOWED" }, 403);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: {
    "Access-Control-Allow-Origin": origin || "https://m9wmtcb782-arch.github.io",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Vary": "Origin"
  }});
  if (req.method !== "GET" && req.method !== "POST") return json({ status: "BLOCKED", error: "METHOD_NOT_ALLOWED" }, 405, origin);

  // Supabase platform verify_jwt=true is required. Do not accept anonymous API-key-only requests.
  const authorization = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(authorization)) return json({ status: "BLOCKED", error: "AUTH_REQUIRED" }, 401, origin);

  const now = Date.now();
  if (now - lastRequestAt < 500) return json({ status: "BLOCKED", error: "RATE_LIMITED" }, 429, origin);
  lastRequestAt = now;

  const url = new URL(req.url);
  const action = url.searchParams.get("action") || "sources";

  if (req.method === "GET" && action === "sources") {
    return json({
      status: "CONFIRMED",
      subsystem: "TIANHENG_OFFICIAL_DATA",
      registry_version: "1.0.0",
      sources_total: SOURCE_REGISTRY.length,
      active_connectors: SOURCE_REGISTRY.filter((s) => s.connector_status === "ACTIVE_CONNECTOR").length,
      catalog_only: SOURCE_REGISTRY.filter((s) => s.connector_status === "CATALOG_ONLY").length,
      sources: SOURCE_REGISTRY,
      persistence: "NOT_CONFIGURED",
      warning: "來源目錄不代表所有資料已下載；授權、資料集覆蓋範圍及更新頻率須逐項驗證。"
    }, 200, origin);
  }

  if (req.method !== "POST" || action !== "worldbank-indicator") {
    return json({ status: "BLOCKED", error: "UNSUPPORTED_ACTION", supported_actions: ["GET ?action=sources", "POST ?action=worldbank-indicator"] }, 400, origin);
  }

  let body: unknown;
  try { body = await req.json(); } catch { return json({ status: "BLOCKED", error: "INVALID_JSON" }, 400, origin); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return json({ status: "BLOCKED", error: "INVALID_BODY" }, 400, origin);
  const input = body as Record<string, unknown>;
  const country = typeof input.country === "string" ? input.country.trim().toUpperCase() : "";
  const indicator = typeof input.indicator === "string" ? input.indicator.trim() : "";
  const start = input.start_year === undefined ? String(new Date().getUTCFullYear() - 5) : input.start_year;
  const end = input.end_year === undefined ? String(new Date().getUTCFullYear()) : input.end_year;
  const perPage = Number.isInteger(input.per_page) ? Math.min(MAX_PER_PAGE, Math.max(1, Number(input.per_page))) : 100;
  if (!/^[A-Z]{2,3}$/.test(country)) return json({ status: "BLOCKED", error: "INVALID_COUNTRY_CODE", expected: "ISO2 or ISO3 code" }, 400, origin);
  if (!/^[A-Z0-9.]{2,32}$/.test(indicator)) return json({ status: "BLOCKED", error: "INVALID_INDICATOR_CODE" }, 400, origin);
  if (!isYear(start) || !isYear(end) || Number(start) > Number(end) || Number(end) - Number(start) > MAX_YEARS) {
    return json({ status: "BLOCKED", error: "INVALID_YEAR_RANGE", maximum_year_span: MAX_YEARS }, 400, origin);
  }

  const endpoint = `${WORLD_BANK_BASE}/country/${encodeURIComponent(country)}/indicator/${encodeURIComponent(indicator)}?date=${start}:${end}&format=json&per_page=${perPage}`;
  try {
    const response = await fetch(endpoint, { headers: { "Accept": "application/json", "User-Agent": "AIVAULT-Tianheng-OfficialData/1.0" }, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    if (!response.ok) return json({ status: "NOT VERIFIED", source: "WORLD_BANK", http_status: response.status, source_url: endpoint, error: "UPSTREAM_SOURCE_ERROR" }, 502, origin);
    const payload = await response.json();
    if (!Array.isArray(payload) || !payload[1] || !Array.isArray(payload[1])) {
      return json({ status: "NOT VERIFIED", source: "WORLD_BANK", source_url: endpoint, error: "UNEXPECTED_SOURCE_RESPONSE", raw_metadata: payload?.[0] ?? null }, 502, origin);
    }
    const meta = payload[0] || {};
    const observations = payload[1].map((row: any) => ({
      source_agency: "World Bank",
      source_id: "WORLD_BANK",
      source_url: endpoint,
      dataset_id: row?.indicator?.id || indicator,
      indicator_code: row?.indicator?.id || indicator,
      indicator_name: row?.indicator?.value || null,
      country_code: row?.country?.id || country,
      country_name: row?.country?.value || null,
      observation_date: row?.date || null,
      value: row?.value ?? null,
      unit: row?.unit || null,
      decimal_places: row?.decimal ?? null,
      retrieved_at: new Date().toISOString(),
      revision_status: "NOT_PROVIDED_BY_CONNECTOR",
      license_status: "VERIFY_DATASET_TERMS"
    }));
    return json({
      status: "REQUIRES_TEST",
      source: "WORLD_BANK",
      source_url: endpoint,
      query: { country, indicator, start_year: start, end_year: end, per_page: perPage },
      metadata: { page: meta.page, pages: meta.pages, per_page: meta.per_page, total: meta.total },
      observations,
      persistence: "NOT_CONFIGURED",
      note: "此端點即時轉取世界銀行官方 API，尚未寫入資料庫；原始資料修訂狀態與授權須依資料集確認。"
    }, 200, origin);
  } catch (error) {
    return json({ status: "NOT VERIFIED", source: "WORLD_BANK", source_url: endpoint, error: error instanceof Error && error.name === "TimeoutError" ? "UPSTREAM_TIMEOUT" : "UPSTREAM_FETCH_FAILED" }, 502, origin);
  }
});
