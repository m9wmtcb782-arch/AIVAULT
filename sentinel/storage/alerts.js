/**
 * Alert Storage — localStorage (Phase 1, zero-cost)
 * 後續可替換為 Supabase（需先檢查現有資料表）
 */
const KEY = 'aivault-sentinel-alerts-v1';

export function saveAlert(alert) {
  const list = getAlerts();
  // 避免重複
  if (!list.find(a => a.id === alert.id)) {
    list.push(alert);
    localStorage.setItem(KEY, JSON.stringify(list.slice(-100))); // 保留最近 100
  }
}

export function getAlerts() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]');
  } catch {
    return [];
  }
}

export function clearAlerts() {
  localStorage.removeItem(KEY);
}