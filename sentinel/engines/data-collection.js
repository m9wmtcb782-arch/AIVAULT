/**
 * Data Collection Engine — Phase 1+
 * 僅合法公開免費來源。不追蹤軍事目標、部隊、軍艦集結或後勤。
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
      category: 'public-safety'
    },
    {
      id: 'eonet',
      name: 'NASA EONET',
      url: 'https://eonet.gsfc.nasa.gov/api/v3/events?limit=10&status=open',
      type: 'disaster',
      category: 'public-safety'
    },
    {
      id: 'fx-open',
      name: 'Open Exchange Rates (free)',
      url: 'https://open.er-api.com/v6/latest/USD',
      type: 'finance',
      category: 'economy'
    }
  ];

  for (const src of sources) {
    try {
      const data = await fetchWithTimeout(src.url);
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        type: src.type,
        category: src.category,
        raw: data,
        fetchedAt: new Date().toISOString(),
        status: 'OK'
      });
    } catch (e) {
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        type: src.type,
        category: src.category,
        raw: null,
        fetchedAt: new Date().toISOString(),
        status: 'FAILED',
        error: e.name === 'AbortError' ? 'TIMEOUT' : e.message,
        note: 'INSUFFICIENT DATA'
      });
    }
  }

  results.push({
    sourceId: 'geopol-public',
    sourceName: '公開政策與外交資訊',
    type: 'geopolitics',
    category: 'peace-risk',
    raw: null,
    fetchedAt: new Date().toISOString(),
    status: 'FAILED',
    error: 'NO_FREE_STABLE_ENDPOINT',
    note: 'INSUFFICIENT DATA — 尚未接入可驗證的免費公開政府公告或國際組織來源。不產生虛假預警。'
  });

  return results;
}