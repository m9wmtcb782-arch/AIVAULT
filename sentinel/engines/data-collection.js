/**
 * Data Collection Engine — Phase 1
 * 僅使用合法公開免費來源，無軍事相關資料
 * NOT VERIFIED: 部分來源可能受 CORS 限制
 */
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
      id: 'fx-frankfurter',
      name: 'Frankfurter FX',
      url: 'https://api.frankfurter.app/latest?from=USD',
      type: 'finance'
    }
  ];

  for (const src of sources) {
    try {
      const res = await fetch(src.url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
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
        error: e.message,
        note: 'INSUFFICIENT DATA'
      });
    }
  }
  return results;
}