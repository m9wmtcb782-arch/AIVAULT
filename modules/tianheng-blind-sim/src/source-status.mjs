/**
 * 天衡｜官方來源狀態顯示。只依 data/national-audit/source-status.json 的紀錄分類並顯示，不改寫、不隱藏、不補假資料。
 * 分類（ui_kind）：
 *   failed        真正的下載或解析失敗（紅色）。沒有標 ui_kind 的紀錄一律當 failed，絕不預設成「沒事」。
 *   unavailable   官方網站本身不提供檔案／擋掉程式存取，本站無法取得（黃色，附具體原因）。
 *   not_ingested  官方來源現在可連線，但尚未納入天衡資料（藍色，不是錯誤）。
 *   ingested      已抓取、解析並寫入後端資料庫、回讀逐列核對過（綠色，附資料版本與列數；不是錯誤）。
 */
export const KINDS = ['failed', 'unavailable', 'not_ingested', 'ingested'];
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export function kindOf(it) { return KINDS.includes(it && it.ui_kind) ? it.ui_kind : 'failed'; }
export function classify(items) { const g = { failed: [], unavailable: [], not_ingested: [], ingested: [] }; for (const it of items || []) g[kindOf(it)].push(it); return g; }
const taipei = (iso) => { if (!iso) return '未記錄'; const d = new Date(iso); return isNaN(d) ? String(iso) : new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(d) + '（台北時間）'; };
const LABEL = { failed: '來源下載或解析失敗', unavailable: '官方來源無法取得（官方不提供或擋掉程式存取，非本站錯誤）', not_ingested: '官方來源現可連線、尚未納入天衡（非錯誤）', ingested: '已納入天衡後端資料庫（參考／明細資料，模擬預設不載入）' };
const STYLE = { failed: 'background:#2a0a0a;color:#ff8899;border:1px solid #662233', unavailable: 'background:#2a2000;color:#ffcc66;border:1px solid #665522', not_ingested: 'background:#08203a;color:#8fd0ff;border:1px solid #1a4a7a', ingested: 'background:#07240f;color:#8fe6a8;border:1px solid #1d6b36' };
export function renderItem(it) {
  const k = kindOf(it); const page = it.dataset || it.official_url || '';
  const link = page ? '<a class="thbs-link" href="' + esc(page) + '" target="_blank" rel="noopener">' + esc(page) + '</a>' : '（紀錄未附網址）';
  const sub = it.dataset && it.official_url && it.dataset !== it.official_url ? '<br>實際測試網址：' + esc(it.official_url) : '';
  return '<div class="thbs-source-status" data-kind="' + k + '" style="' + STYLE[k] + ';padding:8px 10px;margin:8px 0;font-size:12px"><strong>' + esc(LABEL[k]) + '：' + esc(it.name || it.id || '') + '</strong><br>狀態：' + esc(it.status || '未記錄') + '｜最後檢查：' + esc(taipei(it.checked_at)) + '<br>官方頁：' + link + sub + '<br>原因：' + esc(it.reason || it.http || '紀錄沒有寫原因') + (it.alternative ? '<br>目前替代：' + esc(it.alternative) : '') + '</div>';
}
export function renderAll(items) {
  const g = classify(items); const n = (k) => g[k].length;
  if (!items || !items.length) return '';
  return '<p class="thbs-meta" id="thbs-source-summary">官方來源狀態：真正失敗 ' + n('failed') + '｜官方不提供或擋掉 ' + n('unavailable') + '｜可連線尚未納入 ' + n('not_ingested') + '｜已納入資料庫 ' + n('ingested') + '。每筆都附最後檢查時間與原因；這裡不會把任何一筆改寫成成功。</p>' + [...g.failed, ...g.unavailable, ...g.not_ingested, ...g.ingested].map(renderItem).join('');
}
