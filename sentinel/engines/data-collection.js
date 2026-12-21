/**
 * Data Collection Engine — Phase 1
 * 僅使用合法公開免費來源，無軍事相關資料
 * NOT VERIFIED: 瀏覽器實際 CORS 行為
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
      type: 'disaster'
    },
    {
      id: 'fx-open',
      name: 'Open Exchange Rates (free)',
      url: 'https://open.er-api.com/v6/latest/USD',
      type: 'finance'
    }
  ];

  for (const src of sources) {
    try {
      const data = await fetchWithTimeout(src.url);
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        type: src.type,
        raw: data,
        fetchedAt: new Date().toISOString(),
        status: 'OK'
      });
    } catch (e) {
      results.push({
        sourceId: src.id,
        sourceName: src.name,
        type: src.type,
        raw: null,
        fetchedAt: new Date().toISOString(),
        status: 'FAILED',
        error: e.name === 'AbortError' ? 'TIMEOUT' : e.message,
        note: 'INSUFFICIENT DATA'
      });
    }
  }
  return results;
}