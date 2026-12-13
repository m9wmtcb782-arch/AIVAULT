# 天衡 股市判斷分析推理（第 13 引擎資料層）

- Edge Function：supabase/functions/tianheng-stock-reasoning（第一基地 clcddygkaaqqtsbswgdf，verify_jwt=true）。讀取全用呼叫者 JWT，RLS：tax_audit_memberships 成員。
- actions：search（代號⇄名稱）、analyze（走勢判斷＋財稅旗標＋事件重疊＋可用/缺少項目＋補缺）、quote（近即時報價＋休市判斷，快照寫回後端）。
- 分析非投資建議、非違法判定；稅務結論為「天衡依公開財報規則判斷，非審計部官方結論」。

## 後端資料集（public.tax_audit_datasets，metadata->>dataset_id）
| dataset_id | 來源 | 列數（2026-12-13） |
|---|---|---|
| TWSE-TPEX-COMPANY-DIRECTORY | TWSE ISIN strMode=2/4/5 ＋ OpenAPI t187ap03_L / mopsfin_t187ap03_O / _R（權證不收） | 2811 |
| TWSE-TPEX-STOCK-DAILY | TWSE STOCK_DAY / TPEx tradingStock（月檔，一列一月） | 79（函式查詢時自動補近 6 個月） |
| TWSE-TPEX-STOCK-EVENTS | MOPS t05st01 重大訊息、TWSE/TPEx 公布注意／處置 | 1921 |
| TWSE-MIS-QUOTE-SNAPSHOT | mis.twse.com.tw getStockInfo（每檔每分鐘最多一筆） | 由函式寫入 |
| STOCK-GAP-RETRY-QUEUE | 補缺失敗之重試佇列（含每次嘗試 URL／狀態／結果） | 由函式寫入 |

讀回核對：三個匯入資料集的 id:source_hash 排序後 SHA-256 與 expected.json 完全相同（0 不符）。

## 索引（最小、可逆）
create index tax_audit_datasets_ds_id_idx on public.tax_audit_datasets ((metadata->>'dataset_id'), (metadata->>'id'));
create index tax_audit_datasets_ds_code_idx on public.tax_audit_datasets ((metadata->>'dataset_id'), (metadata->>'code'));

## Revert SQL
```sql
delete from public.tax_audit_datasets where metadata->>'dataset_id' in ('TWSE-TPEX-COMPANY-DIRECTORY','TWSE-TPEX-STOCK-DAILY','TWSE-TPEX-STOCK-EVENTS','TWSE-MIS-QUOTE-SNAPSHOT','STOCK-GAP-RETRY-QUEUE');
drop index if exists public.tax_audit_datasets_ds_id_idx;
drop index if exists public.tax_audit_datasets_ds_code_idx;
-- 函式：Supabase Dashboard 刪除 tianheng-stock-reasoning
```

## 重新整理（手動）
node scripts/national-audit/build_company_directory.mjs data/national-audit/stock-market/company-directory.json
STOCKS=2603 node scripts/national-audit/ingest_stock_market.mjs /tmp/stock-data
IMPORTED_BY=<chief_auditor uuid> node scripts/national-audit/stock_market_to_sql.mjs /tmp/stock-data data/national-audit/stock-market/company-directory.json /tmp/sql   # 冪等 insert，分段 ≤50KB 依序執行

## 上市市值前 100 名即時價位（2026-12-13）與 500 修正

- 排名資料集 `TWSE-TOP100-MARKETCAP`（100 列）：TWSE OpenAPI `t187ap03_L` 已發行普通股數 × `STOCK_DAY_ALL` 2026-12-11 收盤價；排除 ETF、TDR(91xx)。來源檔 SHA-256 與擷取時間在每列 metadata。
- Edge Function `tianheng-stock-reasoning` 新增 `action: 'top100'`：2 次 MIS 批次（各 50 檔，失敗重試）＋ 後端日成交最近 30 日收盤；不寫入後端。
- 500（statement timeout）原因：PostgREST 把 `metadata->>'key'` 的 key 當參數，generic plan 用不到運算式索引而全表掃描（約 31 萬列）。修正：RPC `th_ds`／`th_ds_codes`／`th_ds_prefix`（SECURITY INVOKER，RLS 不變，僅 authenticated 可執行）＋索引 `tax_audit_datasets_dsid_prefix_idx`（text_pattern_ops，供 ETF 前綴查詢）。
- 新增物件與還原：見 `top100-mcap/migration.sql`、`top100-mcap/revert.sql`。

