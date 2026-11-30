/**
 * 天衡：按月年中預警排序（瀏覽器可用，無 Node 專屬匯入）。
 * 使用通過冠軍／挑戰者閘門的月度 strict10 排序模型（小型神經網路），
 * 依「當年最新已公布月份」以前的資料，排出哪些稅目較可能全年偏離預算超過 10 個百分點。
 * 這是模型排序／事前預警（MODEL_PREDICTION），不是事實，也不是違法判定。
 */
import { buildMonthlyRows, MONTHLY_FEATURE_NAMES } from '../../adaptive-weights/tasks/tianheng-monthly.mjs';
import { predictMlp } from '../../adaptive-weights/src/mlp.mjs';
import { sha256Hex, fingerprintGroups } from '../../adaptive-weights/src/sha256.mjs';
import { canonical } from './weights.mjs';

export const MONTHLY_KIND = 'mof-tax-monthly-i2401';
export const MONTHLY_RANK_LABEL = '模型排序／事前預警（MODEL_PREDICTION）：依當年已公布月份推估全年偏離預算超過 10 個百分點的可能性；不是事實，也不是違法判定。';

const groupsOf = (P) => ({ W1: Float64Array.from(P.W1), b1: Float64Array.from(P.b1), w2: Float64Array.from(P.w2), b2: Float64Array.from(P.b2) });

export function verifyMonthlyRankArtifact(doc) {
  if (!doc || doc.format !== 'tianheng-monthly-rank-v1') throw Object.assign(new Error('不是 tianheng-monthly-rank-v1 權重檔'), { code: 'WEIGHTS_FORMAT' });
  if (fingerprintGroups(groupsOf(doc.model.params)) !== doc.model.sha256) throw Object.assign(new Error('月度排序權重雜湊不符'), { code: 'WEIGHTS_SHA' });
  const body = { ...doc }; delete body.sha256;
  if (sha256Hex(canonical(body)) !== doc.sha256) throw Object.assign(new Error('月度排序權重檔整體雜湊不符'), { code: 'WEIGHTS_SHA' });
  if (JSON.stringify(doc.model.feature_names) !== JSON.stringify(MONTHLY_FEATURE_NAMES)) throw Object.assign(new Error('特徵名稱與程式不一致'), { code: 'WEIGHTS_FEATURES' });
  return true;
}

/** 把倉庫列檔（parsed/MOF-TAX-MONTHLY-I2401.rows.json）轉成引擎來源。 */
export function monthlySourceFromRowsFile(doc, meta = {}) {
  const columns = []; const seenCol = new Set(); const by = new Map();
  for (const [y, m, item, v] of doc.rows) {
    if (!seenCol.has(item)) { seenCol.add(item); columns.push(item); }
    const k = y * 100 + m; if (!by.has(k)) by.set(k, { year: y, month: m, values: {} });
    by.get(k).values[item] = v;
  }
  const months = [...by.values()].sort((a, b) => a.year * 100 + a.month - (b.year * 100 + b.month));
  for (const r of months) for (const c of columns) if (!(c in r.values)) r.values[c] = null;
  return { source: { source_id: doc.dataset_id, content_sha256: doc.source_sha256, ...meta }, parsed: { kind: MONTHLY_KIND, source_sha256: doc.source_sha256, columns, months } };
}

export function monthlyRanking(sources, artifact, { top = null } = {}) {
  verifyMonthlyRankArtifact(artifact);
  const ann = (sources || []).find((s) => s.parsed?.kind === 'mof-tax-budget-actual-16910');
  const mon = (sources || []).find((s) => s.parsed?.kind === MONTHLY_KIND);
  const base = { status_tag: 'MODEL_PREDICTION', label: MONTHLY_RANK_LABEL + (artifact.data_window ? `資料範圍：按月快照 ${artifact.data_window}。` : ''), data_window: artifact.data_window || null, model_version_sha256: artifact.model.sha256, artifact_sha256: artifact.sha256, gate: artifact.gate_evidence };
  if (!ann || !mon) return { ...base, status: 'BLOCKED', reason: !mon ? '沒有按月資料（i2401）來源。' : '沒有 16910 年度預算／實徵來源。', items: [] };
  const months = mon.parsed.months;
  const last = months[months.length - 1];
  if (last.month === 12) return { ...base, status: 'NOT_APPLICABLE', as_of: `${last.year}/${last.month}`, reason: '最新月份是 12 月，全年實徵已知，不需要年中預警。', items: [] };
  const rows = buildMonthlyRows(mon.parsed.columns, months, ann.parsed.records || [], { months: [last.month], years: [last.year] }).rows;
  if (!rows.length) return { ...base, status: 'BLOCKED', as_of: `${last.year}/${last.month}`, reason: `${last.year} 年沒有可用的預算或前一年完整資料。`, items: [] };
  const M = artifact.model;
  const X = rows.map((r) => r.x.map((v, j) => (v - M.mu[j]) / M.sd[j]));
  const p = predictMlp({ ...groupsOf(M.params), d: M.d, h: M.h }, X);
  const items = rows.map((r, i) => ({
    item: r.item, p: Math.round(p[i] * 1e6) / 1e6, pace_achievement_pct: Math.round(r.pace_achievement_pct * 10) / 10,
    ytd_thousand: r.ytd_thousand, budget_thousand: r.budget_thousand, is_aggregate: r.is_aggregate, monthly_column: r.column, status_tag: 'MODEL_PREDICTION'
  })).sort((a, b) => b.p - a.p || a.item.localeCompare(b.item)).map((x, i) => ({ rank: i + 1, ...x }));
  return {
    ...base, status: 'OK', as_of: `${last.year}/${last.month}`, fiscal_year: last.year, month: last.month,
    data: { monthly_sha256: mon.parsed.source_sha256 || mon.source?.content_sha256, annual_sha256: ann.source?.content_sha256 || ann.parsed?.sha256 || null },
    scored: items.length, items: top ? items.slice(0, top) : items
  };
}
