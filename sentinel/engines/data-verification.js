/**
 * Data Verification Engine — Phase 1 (strict schema)
 * 下載成功 ≠ 多來源證實
 */
export function verifyData(collected) {
  return collected.map(item => {
    const base = {
      ...item,
      verified: false,
      confidence: 0,
      verificationNotes: [],
      dataUpdatedAt: null,
      multiSourceConfirmed: false
    };

    if (item.status !== 'OK' || item.raw == null) {
      base.verificationNotes.push(item.note || 'INSUFFICIENT DATA');
      return base;
    }

    if (item.sourceId === 'usgs-eq') {
      const raw = item.raw;
      if (raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
        base.status = 'FAILED';
        base.verificationNotes.push('USGS 格式不符：需要 FeatureCollection 與 features 陣列');
        return base;
      }
      base.verified = true;
      base.confidence = 80;
      base.dataUpdatedAt = raw.metadata?.generated ? new Date(raw.metadata.generated).toISOString() : item.fetchedAt;
      base.verificationNotes.push('符合 FeatureCollection 與 features 陣列');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    if (item.sourceId === 'eonet') {
      const raw = item.raw;
      if (!Array.isArray(raw.events)) {
        base.status = 'FAILED';
        base.verificationNotes.push('EONET 格式不符：需要 events 陣列');
        return base;
      }
      base.verified = true;
      base.confidence = 75;
      base.dataUpdatedAt = item.fetchedAt;
      base.verificationNotes.push('符合 events 陣列');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    if (item.sourceId === 'fx-open') {
      const raw = item.raw;
      if (raw.result !== 'success' || raw.base_code !== 'USD' || typeof raw.rates?.TWD !== 'number') {
        base.status = 'FAILED';
        base.verificationNotes.push('匯率格式不符：需要 result=success、base_code=USD、rates.TWD 為數字');
        return base;
      }
      if (!raw.time_last_update_utc && !raw.time_last_update_unix) {
        base.status = 'FAILED';
        base.verificationNotes.push('缺少資料更新時間');
        return base;
      }
      base.verified = true;
      base.confidence = 75;
      base.dataUpdatedAt = raw.time_last_update_utc || new Date(raw.time_last_update_unix * 1000).toISOString();
      base.verificationNotes.push('符合匯率格式（result、base_code、rates.TWD、更新時間）');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    base.verificationNotes.push('未知來源類型，不予驗證');
    return base;
  });
}