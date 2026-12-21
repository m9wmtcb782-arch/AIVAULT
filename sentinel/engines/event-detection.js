/**
 * Event Detection Engine — Phase 1
 */
export function detectEvents(verifiedData) {
  const events = [];
  const seen = new Set();
  for (const item of verifiedData) {
    if (!item.verified) continue;
    if (item.sourceId === 'usgs-eq' && item.raw?.features) {
      item.raw.features.slice(0, 5).forEach(f => {
        const mag = f.properties?.mag;
        if (typeof mag !== 'number' || mag < 4.5) return;
        const id = String(f.id || '');
        if (!id || seen.has(id)) return;
        seen.add(id);
        events.push({
          id,
          title: `地震 M${mag} - ${String(f.properties.place || '未知')}`,
          type: 'disaster',
          source: item.sourceName,
          time: f.properties.time ? new Date(f.properties.time).toLocaleString('zh-TW') : item.fetchedAt,
          raw: f,
          confidence: item.confidence
        });
      });
    }
    if (item.sourceId === 'fx-open' && item.raw?.rates) {
      const usdTwd = item.raw.rates.TWD;
      if (typeof usdTwd === 'number') {
        const id = 'fx-usd-twd-' + (item.raw.time_last_update_unix || item.fetchedAt);
        if (!seen.has(id)) {
          seen.add(id);
          events.push({
            id,
            title: `USD/TWD 匯率 ${usdTwd.toFixed(2)}`,
            type: 'finance',
            source: item.sourceName,
            time: item.raw.time_last_update_utc || item.fetchedAt,
            raw: item.raw,
            confidence: item.confidence
          });
        }
      }
    }
  }
  return events;
}