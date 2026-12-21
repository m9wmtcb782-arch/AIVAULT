/**
 * Event Detection Engine — Phase 1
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
          type: 'disaster',
          source: item.sourceName,
          time: f.properties.time ? new Date(f.properties.time).toLocaleString('zh-TW') : item.fetchedAt,
          raw: f,
          confidence: item.confidence,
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
          type: 'finance',
          source: item.sourceName,
          time: item.dataUpdatedAt || item.fetchedAt,
          raw: item.raw,
          confidence: item.confidence,
          multiSourceConfirmed: false
        });
      }
    }
  }
  return events;
}