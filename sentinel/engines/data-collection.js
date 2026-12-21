/**
 * Data Collection Engine — Phase 1+
 * 僅合法公開免費來源。不追蹤軍事目標、部隊、軍艦集結或後勤。
 * 實測結果（2026-12-21）：
 * - data.gov.tw/api/front/news/export ：POST 200，但 CORS 僅限 https://data.gov.tw，瀏覽器端無法直接使用。
 * - mofa.gov.tw OpenData RSS：HTTP 200，無 Access-Control-Allow-Origin。
 * - opendata.ey.gov.tw/api/v1/News：重定向後 410。
 * - World Bank API：多次逾時。
 * 因此不接入，標示 INSUFFICIENT DATA。
 * NOT VERIFIED: 瀏覽器實際 CORS
 */
const TIMEOUT_MS = 12000;

async function fetchWithTimeout(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function collectPublicData() {
  const results = [];
  const sources = [
    {
      id: 'usgs-eq',
      name: 'USGS Earthquakes',
      url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_day.geojson',
      type: 'disaster',
      category: 'public-safety',
      signalType: 'risk'
    },
    {
      id: 'eonet',
      name: 'NASA EONET',
      url: 'https://eonet.gsfc.nasa.gov/api/v3/events?limit=10&status=open',
      type: 'disaster',
      category: 'public-safety',
      signalType: 'risk'
    },
    {
      id: 'fx-open',
      name: 'Open Exchange Rates (free)',
      url: 'https://open.er-api.com/v6/latest/USD',
      type: 'finance',
      category: 'economy',
      signalType: 'neutral'
    }
  ];

  for (const src of sources) {
    try {
      const data = await fetchWithTimeout(src.url);
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        sourceUrl: src.url,
        type: src.type,
        category: src.category,
        signalType: src.signalType,
        raw: data,
        fetchedAt: new Date().toISOString(),
        status: 'OK'
      });
    } catch (e) {
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        sourceUrl: src.url,
        type: src.type,
        category: src.category,
        signalType: src.signalType,
        raw: null,
        fetchedAt: new Date().toISOString(),
        status: 'FAILED',
        error: e.name === 'AbortError' ? 'TIMEOUT' : e.message,
        note: 'INSUFFICIENT DATA'
      });
    }
  }

  // 實測失敗的官方來源（不產生事件）
  results.push({
    sourceId: 'tw-gov-news',
    sourceName: '台灣政府資料開放平台最新消息',
    sourceUrl: 'https://data.gov.tw/api/front/news/export',
    type: 'official',
    category: 'public-safety',
    signalType: 'neutral',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'FAILED',
    error: 'CORS_RESTRICTED',
    note: 'INSUFFICIENT DATA — 實測 POST 200，但 CORS 僅限 data.gov.tw 原站，瀏覽器端無法直接使用。不產生虛假事件。'
  });
  results.push({
    sourceId: 'mofa-rss',
    sourceName: '外交部最新消息 RSS',
    sourceUrl: 'https://www.mofa.gov.tw/OpenData.aspx?SN=8ABA444B9AC1360F',
    type: 'official',
    category: 'diplomacy',
    signalType: 'neutral',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'FAILED',
    error: 'NO_CORS',
    note: 'INSUFFICIENT DATA — 實測 HTTP 200，無 Access-Control-Allow-Origin。不產生虛假事件。'
  });
  results.push({
    sourceId: 'ey-news',
    sourceName: '行政院即時新聞 Open Data',
    sourceUrl: 'https://opendata.ey.gov.tw/api/v1/News',
    type: 'official',
    category: 'public-safety',
    signalType: 'neutral',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'FAILED',
    error: 'HTTP_410',
    note: 'INSUFFICIENT DATA — 實測重定向後 410 Gone。不產生虛假事件。'
  });
  results.push({
    sourceId: 'geopol-public',
    sourceName: '公開政策與外交資訊',
    sourceUrl: null,
    type: 'geopolitics',
    category: 'peace-risk',
    signalType: 'neutral',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'FAILED',
    error: 'NO_FREE_STABLE_ENDPOINT',
    note: 'INSUFFICIENT DATA — 尚未找到可驗證、免費、有 CORS 的公開政府公告或國際組織來源。不產生虛假預警。'
  });

  return results;
}