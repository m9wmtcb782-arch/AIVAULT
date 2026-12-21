/**
 * Event Detection Engine — Phase 1.6.1
 * 領域分離。地震需明確地理相關性才可標記台灣相關。
 */
function isTaiwanRelated(place, coords) {
  if (typeof place === 'string') {
    const p = place.toLowerCase();
    if (p.includes('taiwan') || p.includes('台灣') || p.includes('台北') || p.includes('高雄') || p.includes('台南') || p.includes('台中')) {
      return { related: true, basis: `place 含台灣相關關鍵字：${place}` };
    }
  }
  if (Array.isArray(coords) && coords.length >= 2) {
    const [lon, lat] = coords;
    if (typeof lat === 'number' && typeof lon === 'number' && lat >= 21.5 && lat <= 25.5 && lon >= 119.5 && lon <= 122.5) {
      return { related: true, basis: `座標位於台灣近海範圍（${lat.toFixed(2)}, ${lon.toFixed(2)}）` };
    }
  }
  return { related: false, basis: '無明確台灣地理相關依據' };
}

export function detectEvents(verifiedData) {
  const events = [];
  const seen = new Set();
  for (const item of verifiedData) {
    if (item.schemaStatus !== 'OK') continue;
    if (item.sourceId === 'usgs-eq' && Array.isArray(item.raw?.features)) {
      item.raw.features.slice(0, 10).forEach(f => {
        const mag = f.properties?.mag;
        if (typeof mag !== 'number' || mag < 4.5) return;
        const id = String(f.id || '');
        if (!id || seen.has(id)) return;
        seen.add(id);
        const geo = isTaiwanRelated(f.properties?.place, f.geometry?.coordinates);
        events.push({
          id,
          title: `地震 M${mag} - ${String(f.properties.place || '未知')}`,
          domain: 'natural_disaster',
          type: 'disaster',
          signalType: 'risk',
          source: item.sourceName,
          sourceUrl: item.sourceUrl,
          time: f.properties.time ? new Date(f.properties.time).toLocaleString('zh-TW') : item.fetchedAt,
          raw: f,
          sourceCredibility: item.sourceCredibility,
          multiSourceConfirmed: false,
          taiwanRelated: geo.related,
          taiwanRelatedBasis: geo.basis,
          retrievalStatus: item.retrievalStatus,
          schemaStatus: item.schemaStatus,
          sourceValidationStatus: item.schemaStatus === 'OK' ? 'BASIC_PASS' : 'FAILED',
          corroborationStatus: 'SINGLE_SOURCE',
          eventVerificationStatus: 'PENDING'
        });
      });
    }
    if (item.sourceId === 'eonet' && Array.isArray(item.raw?.events)) {
      item.raw.events.slice(0, 5).forEach(ev => {
        const id = String(ev.id || '');
        if (!id || seen.has(id)) return;
        seen.add(id);
        const cat = Array.isArray(ev.categories) && ev.categories[0]?.title ? ev.categories[0].title : '自然事件';
        events.push({
          id,
          title: `${cat} - ${String(ev.title || '未知')}`,
          domain: 'natural_disaster',
          type: 'disaster',
          signalType: 'risk',
          source: item.sourceName,
          sourceUrl: item.sourceUrl,
          time: ev.geometry?.[0]?.date || item.fetchedAt,
          raw: ev,
          sourceCredibility: item.sourceCredibility,
          multiSourceConfirmed: false,
          taiwanRelated: false,
          taiwanRelatedBasis: '無明確台灣地理相關依據',
          retrievalStatus: item.retrievalStatus,
          schemaStatus: item.schemaStatus,
          sourceValidationStatus: item.schemaStatus === 'OK' ? 'BASIC_PASS' : 'FAILED',
          corroborationStatus: 'SINGLE_SOURCE',
          eventVerificationStatus: 'PENDING'
        });
      });
    }
    if (item.sourceId === 'fx-open' && typeof item.raw?.rates?.TWD === 'number') {
      const id = 'fx-usd-twd';
      if (!seen.has(id)) {
        seen.add(id);
        events.push({
          id,
          title: `USD/TWD 匯率 ${item.raw.rates.TWD.toFixed(2)}`,
          domain: 'economic',
          type: 'finance',
          signalType: 'neutral',
          source: item.sourceName,
          sourceUrl: item.sourceUrl,
          time: item.dataUpdatedAt || item.fetchedAt,
          raw: item.raw,
          sourceCredibility: item.sourceCredibility,
          multiSourceConfirmed: false,
          taiwanRelated: false,
          taiwanRelatedBasis: '非地震事件',
          retrievalStatus: item.retrievalStatus,
          schemaStatus: item.schemaStatus,
          sourceValidationStatus: item.schemaStatus === 'OK' ? 'BASIC_PASS' : 'FAILED',
          corroborationStatus: 'SINGLE_SOURCE',
          eventVerificationStatus: 'PENDING'
        });
      }
    }
  }
  return events;
}