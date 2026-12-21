/**
 * Data Verification Engine — Phase 1
 * 來源驗證與基本交叉查證
 */
export function verifyData(collected) {
  return collected.map(item => {
    const verified = {
      ...item,
      verified: item.status === 'OK' && item.raw != null,
      confidence: item.status === 'OK' ? 70 : 0,
      verificationNotes: item.status === 'OK' ? '公開來源直接取得' : 'INSUFFICIENT DATA'
    };
    if (item.sourceId === 'usgs-eq' && item.raw?.features) {
      verified.confidence = 85;
    }
    return verified;
  });
}