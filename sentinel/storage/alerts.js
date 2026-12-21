/**
 * Alert Storage — localStorage (Phase 1, zero-cost)
 * 不保存大型 raw。處理據壞 JSON 與 QuotaExceededError。
 */
const KEY = 'aivault-sentinel-alerts-v1';
const MAX = 100;

function stripLarge(alert) {
  const { raw, evidence, ...rest } = alert;
  return rest;
}

export function getAlerts() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed;
  } catch {
    return [];
  }
}

export function upsertAlert(alert) {
  const list = getAlerts();
  const clean = stripLarge(alert);
  const idx = list.findIndex(a => a.id === clean.id);
  if (idx >= 0) {
    list[idx] = {
      ...list[idx],
      ...clean,
      createdAt: list[idx].createdAt || new Date().toISOString(),
      lastConfirmedAt: new Date().toISOString(),
      status: clean.status || list[idx].status
    };
  } else {
    list.push({
      ...clean,
      createdAt: new Date().toISOString(),
      lastConfirmedAt: new Date().toISOString()
    });
  }
  const trimmed = list.slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(trimmed));
    return { ok: true, updated: idx >= 0 };
  } catch (e) {
    if (e.name === 'QuotaExceededError' || e.code === 22) {
      return { ok: false, error: 'QuotaExceededError', message: '儲存空間不足，警報未保存' };
    }
    return { ok: false, error: e.name || 'StorageError', message: e.message || '儲存失敗' };
  }
}

export function clearAlerts() {
  try {
    localStorage.removeItem(KEY);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.name, message: e.message };
  }
}