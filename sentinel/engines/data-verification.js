/**
 * Data Verification Engine — Phase 1.6
 * 下載成功 ≠ 事件已證實
 */
export function verifyData(collected) {
  return collected.map(item => {
    const base = {
      ...item,
      retrievalStatus: item.status === 'OK' ? 'OK' : 'FAILED',
      schemaStatus: 'NOT_CHECKED',
      sourceCredibility: { value: null, basis: 'UNCALIBRATED', note: '未校準指標，不代表事件機率' },
      corroborationStatus: 'SINGLE_SOURCE',
      dataFreshness: null,
      verified: false,
      verificationNotes: [],
      dataUpdatedAt: null,
      multiSourceConfirmed: false
    };

    if (item.status !== 'OK' || item.raw == null) {
      base.schemaStatus = 'FAILED';
      base.verificationNotes.push(item.note || 'INSUFFICIENT DATA');
      return base;
    }

    if (item.sourceId === 'usgs-eq') {
      const raw = item.raw;
      if (raw.type !== 'FeatureCollection' || !Array.isArray(raw.features)) {
        base.schemaStatus = 'FAILED';
        base.verificationNotes.push('USGS 格式不符：需要 FeatureCollection 與 features 陣列');
        return base;
      }
      base.schemaStatus = 'OK';
      base.verified = true;
      base.sourceCredibility = { value: 80, basis: 'PUBLIC_AUTHORITATIVE', note: '公開機構資料，未校準，非機率' };
      base.dataUpdatedAt = raw.metadata?.generated ? new Date(raw.metadata.generated).toISOString() : item.fetchedAt;
      base.dataFreshness = base.dataUpdatedAt;
      base.verificationNotes.push('符合 FeatureCollection 與 features 陣列');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    if (item.sourceId === 'eonet') {
      const raw = item.raw;
      if (!Array.isArray(raw.events)) {
        base.schemaStatus = 'FAILED';
        base.verificationNotes.push('EONET 格式不符：需要 events 陣列');
        return base;
      }
      base.schemaStatus = 'OK';
      base.verified = true;
      base.sourceCredibility = { value: 75, basis: 'PUBLIC_AUTHORITATIVE', note: '公開機構資料，未校準，非機率' };
      base.dataUpdatedAt = item.fetchedAt;
      base.dataFreshness = item.fetchedAt;
      base.verificationNotes.push('符合 events 陣列');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    if (item.sourceId === 'fx-open') {
      const raw = item.raw;
      if (raw.result !== 'success' || raw.base_code !== 'USD' || typeof raw.rates?.TWD !== 'number') {
        base.schemaStatus = 'FAILED';
        base.verificationNotes.push('匯率格式不符：需要 result=success、base_code=USD、rates.TWD 為數字');
        return base;
      }
      if (!raw.time_last_update_utc && !raw.time_last_update_unix) {
        base.schemaStatus = 'FAILED';
        base.verificationNotes.push('缺少資料更新時間');
        return base;
      }
      base.schemaStatus = 'OK';
      base.verified = true;
      base.sourceCredibility = { value: 75, basis: 'PUBLIC_MARKET', note: '公開匯率資料，未校準，非機率' };
      base.dataUpdatedAt = raw.time_last_update_utc || new Date(raw.time_last_update_unix * 1000).toISOString();
      base.dataFreshness = base.dataUpdatedAt;
      base.verificationNotes.push('符合匯率格式（result、base_code、rates.TWD、更新時間）');
      base.verificationNotes.push('單一公開來源，未做多來源交叉證實');
      return base;
    }

    base.verificationNotes.push('未知來源類型，不予驗證');
    return base;
  });
}