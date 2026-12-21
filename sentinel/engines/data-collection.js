/**
 * Data Collection Engine — Phase 1.6
 * 僅合法公開免費來源。不追蹤軍事目標、部隊、軍艦集結或後勤。
 * 歷史測試結果（2026-12-21）與即時連線狀態分開記錄。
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
      domain: 'natural_disaster',
      type: 'disaster',
      category: 'public-safety',
      signalType: 'risk'
    },
    {
      id: 'eonet',
      name: 'NASA EONET',
      url: 'https://eonet.gsfc.nasa.gov/api/v3/events?limit=10&status=open',
      domain: 'natural_disaster',
      type: 'disaster',
      category: 'public-safety',
      signalType: 'risk'
    },
    {
      id: 'fx-open',
      name: 'Open Exchange Rates (free)',
      url: 'https://open.er-api.com/v6/latest/USD',
      domain: 'economic',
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
        domain: src.domain,
        type: src.type,
        category: src.category,
        signalType: src.signalType,
        raw: data,
        fetchedAt: new Date().toISOString(),
        status: 'OK',
        liveStatus: 'OK',
        historicalTest: null
      });
    } catch (e) {
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        sourceUrl: src.url,
        domain: src.domain,
        type: src.type,
        category: src.category,
        signalType: src.signalType,
        raw: null,
        fetchedAt: new Date().toISOString(),
        status: 'FAILED',
        liveStatus: 'FAILED',
        error: e.name === 'AbortError' ? 'TIMEOUT' : e.message,
        note: 'INSUFFICIENT DATA',
        historicalTest: null
      });
    }
  }

  // 歷史測試結果（不等於本次即時狀態；未重新測試時標 NOT VERIFIED）
  const historical = [
    {
      sourceId: 'tw-gov-news',
      sourceName: '台灣政府資料開放平台最新消息',
      sourceUrl: 'https://data.gov.tw/api/front/news/export',
      domain: 'public_safety',
      historicalTest: { date: '2026-12-21', http: 'POST 200', cors: 'RESTRICTED', schema: 'NOT_CHECKED', note: 'CORS 僅限 data.gov.tw' }
    },
    {
      sourceId: 'mofa-rss',
      sourceName: '外交部最新消息 RSS',
      sourceUrl: 'https://www.mofa.gov.tw/OpenData.aspx?SN=8ABA444B9AC1360F',
      domain: 'geopolitical',
      historicalTest: { date: '2026-12-21', http: '200', cors: 'NONE', schema: 'NOT_CHECKED', note: '無 Access-Control-Allow-Origin' }
    },
    {
      sourceId: 'ey-news',
      sourceName: '行政院即時新聞 Open Data',
      sourceUrl: 'https://opendata.ey.gov.tw/api/v1/News',
      domain: 'public_safety',
      historicalTest: { date: '2026-12-21', http: '410', cors: 'N/A', schema: 'NOT_CHECKED', note: '重定向後 410 Gone' }
    }
  ];

  for (const h of historical) {
    results.push({
      sourceId: h.sourceId,
      sourceName: h.sourceName,
      sourceUrl: h.sourceUrl,
      domain: h.domain,
      type: 'official',
      category: 'official',
      signalType: 'neutral',
      raw: null,
      fetchedAt: new Date().toISOString(),
      status: 'NOT_VERIFIED',
      liveStatus: 'NOT_VERIFIED',
      historicalTest: h.historicalTest,
      note: `INSUFFICIENT DATA — 歷史測試（${h.historicalTest.date}）：${h.historicalTest.note}。本次未重新即時測試，標記 NOT VERIFIED。不產生虛假事件。`
    });
  }

  results.push({
    sourceId: 'geopol-public',
    sourceName: '公開政策與外交資訊',
    sourceUrl: null,
    domain: 'geopolitical',
    type: 'geopolitics',
    category: 'peace-risk',
    signalType: 'neutral',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'NOT_VERIFIED',
    liveStatus: 'NOT_VERIFIED',
    historicalTest: null,
    note: 'INSUFFICIENT DATA — 尚未找到可驗證、免費、有 CORS 的公開政府公告或國際組織來源。不產生虛假預警。'
  });

  return results;
}