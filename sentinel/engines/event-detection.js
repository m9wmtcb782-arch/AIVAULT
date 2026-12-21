/**
 * Event Detection Engine — Phase 1
 */
export function detectEvents(verifiedData) {
  const events = [];
  for (const item of verifiedData) {
    if (!item.verified) continue;
    if (item.sourceId === 'usgs-eq' && item.raw?.features) {
      item.raw.features.slice(0, 5).forEach(f => {
        const mag = f.properties.mag;
        if (mag >= 4.5) {
          events.push({
            id: f.id,
            title: `地震 M${mag} - ${f.properties.place}`,
            type: 'disaster',
            source: item.sourceName,
            time: new Date(f.properties.time).toLocaleString('zh-TW'),
            raw: f,
            confidence: item.confidence
          });
        }
      });
    }
    if (item.sourceId === 'fx-frankfurter' && item.raw?.rates) {
      const usdTwd = item.raw.rates.TWD;
      if (usdTwd) {
        events.push({
          id: 'fx-usd-twd',
          title: `USD/TWD 匯率 ${usdTwd.toFixed(2)}`,
          type: 'finance',
          source: item.sourceName,
          time: item.raw.date,
          raw: item.raw,
          confidence: item.confidence
        });
      }
    }
  }
  return events;
}