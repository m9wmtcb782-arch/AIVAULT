/**
 * Event Detection Engine — Phase 1.6
 * 領域分離：geopolitical / economic / natural_disaster / public_safety / peace_signal
 */
export function detectEvents(verifiedData) {
  const events = [];
  const seen = new Set();
  for (const item of verifiedData) {
    if (!item.verified) continue;
    if (item.sourceId === 'usgs-eq' && Array.isArray(item.raw?.features)) {
      item.raw.features.slice(0, 5).forEach(f => {
        const mag = f.properties?.mag;
        if (typeof mag !== 'number' || mag < 4.5) return;
        const id = String(f.id || '');
        if (!id || seen.has(id)) return;
        seen.add(id);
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
          multiSourceConfirmed: false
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
          multiSourceConfirmed: false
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
          multiSourceConfirmed: false
        });
      }
    }
  }
  return events;
}