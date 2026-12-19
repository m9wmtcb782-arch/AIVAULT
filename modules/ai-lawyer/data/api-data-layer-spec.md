# AIVAULT AI LAWYER — 資料層規格（Bot 02，第二階段草稿）

狀態：設計草稿，**未實作、未部署**。所有資料表依 `data/ai-lawyer/migrations/001_ai_lawyer_schema_extension.up.sql`（尚未套用）。

## 0. 共通規則

### 0.1 路由與 Edge Function 上限
- 第一基地目前已部署 **107 個** Edge Functions，超過 100 個上限（CONFIRMED）→ **不得新增 Function**。
- 建議：把 `legal-research` 擴充為多路由處理器，依 `path` 或 body `route` 分派：
  - `route=research` → /api/legal/research
  - `route=statutes` → /api/legal/statutes
  - `route=judgments` → /api/legal/judgments
  - `route=sentiment` → /api/legal/sentiment
- **相容性要求**：沒有 `route` 參數的舊請求，必須維持 v29 原本行為與回應格式（`{query|question, kind}` → 即時抓官方網頁）。
- 前端若需要漂亮路徑 `/api/legal/*`，可由前端或既有閘道轉成 `/functions/v1/legal-research?route=...`；GitHub Pages 無法做伺服器端 rewrite（NOT VERIFIED：尚未確認前端部署方式）。
- 匯入端使用既有 `dark-star-legal-ingest`，但**不改其既有 PRC 憲法匯入流程**；新增 `mode=ai_lawyer_*` 分支處理臺灣開放資料（見 edge-functions-draft/README.md）。

### 0.2 存取模型（RLS）
- 新表全部啟用 RLS。公開官方資料（法規、版本、條文、差異、未移除裁判、解釋、引用、新聞的標題摘要、輿論快照、法域、來源登錄）開放 `anon`、`authenticated` **只讀**。
- `ai_lawyer_import_batches`、`ai_lawyer_import_failures` 沒有前端 policy，只有 service_role 可讀寫。
- 寫入一律由 Edge Function 以 service role 在伺服器端執行；service role key 只存在 Edge Function 環境變數，不進前端、不寫進程式碼。
- 既有 `dark_star_legal_*` 維持現狀（RLS 啟用、無 policy、anon 無 SELECT），因為其中有使用者自有教材，**不得公開**。
- 查詢函式 `ai_lawyer_statute_articles_at` 為 SECURITY INVOKER，固定 `search_path`。

### 0.3 共通回應格式
```json
{
  "ok": true,
  "data": [],
  "page": { "limit": 20, "next_cursor": null },
  "provenance": {
    "source_key": "TW_MOJ_LAW_OPENAPI_CH_LAW",
    "provider": "法務部全國法規資料庫",
    "license": "政府資料開放授權條款-第1版",
    "source_update_label": "2026/12/11",
    "retrieved_at": "ISO-8601"
  },
  "verification": "CONFIRMED | NOT VERIFIED | REQUIRES REVIEW | REJECTED | PENDING",
  "disclaimer": "本資料為公開法規資料整理，不構成法律意見。"
}
```
錯誤：`{ "ok": false, "error": "CODE", "message": "..." }`，HTTP 400/404/405/429/500/503。

### 0.4 分頁
- 使用 keyset cursor（不用 OFFSET，避免大表掃描）：`cursor` = base64(`{"k": <排序鍵>, "id": <uuid>}`)。
- `limit` 預設 20，最大 100。

### 0.5 法域與語言
- `jurisdiction` 預設 `TW`，對應 `ai_lawyer_jurisdictions.jurisdiction_code`；`language` 預設 `zh-Hant`。

---

## 1. /api/legal/statutes

用途：查法規清單、單一法規、指定條文、指定日期適用版本、新舊法差異。

### 請求（GET 或 POST JSON）
| 參數 | 說明 |
|---|---|
| jurisdiction | 預設 TW |
| statute_code | 全國法規資料庫 pcode，例如 B0000001 |
| title | 法規名稱（完全或前綴比對） |
| article | 條號，例如 `15-1` |
| as_of | 日期 YYYY-MM-DD；有值時做 point-in-time 查詢 |
| q | 關鍵詞（條文內容） |
| level | constitution / law / order |
| status | current / abolished |
| diff_from, diff_to | 版本 id，取新舊差異 |
| limit, cursor | 分頁 |

### 回應 data 範例
```json
[{
  "statute_code": "B0000001",
  "title": "民法",
  "jurisdiction_code": "TW",
  "language_code": "zh-Hant",
  "version": { "version_id": "uuid", "amended_date": "2026-08-17", "effective_date": null, "effective_basis": "unknown", "is_current": true },
  "article": { "article_key": "184", "article_no_raw": "第 184 條", "content": "..." , "content_sha256": "..." },
  "official_url": "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001"
}]
```

### 背後資料表與索引
- `ai_lawyer_statutes`：unique (jurisdiction_code, language_code, statute_code)、`ai_lawyer_statutes_title_idx`
- `ai_lawyer_statute_versions`：`ai_lawyer_statute_versions_current_uidx`、`ai_lawyer_statute_versions_pit_idx`
- `ai_lawyer_statute_articles`：`ai_lawyer_statute_articles_key_idx (statute_id, article_key)`、GIN `ai_lawyer_statute_articles_search_idx`
- 檢視 `ai_lawyer_current_articles_v`（security_invoker）
- 差異：`ai_lawyer_statute_diffs`

### Point-in-time 查詢
```sql
select * from public.ai_lawyer_statute_articles_at('B0000001', date '2010-01-01', 'TW', '184');
```
規則：
1. 只採用 `effective_from` 不為 NULL 的版本；`effective_from <= as_of` 且 (`effective_to` 為 NULL 或 `as_of < effective_to`)。區間採 PR #157 的半開區間 [effective_from, effective_to)，結束日不含當天。（第一階段草稿原寫 `valid_to >= as_of` 的閉區間，Steps 1–3 已改為半開區間以對齊 PR #157。）
2. 若沒有版本涵蓋該日期（例如歷史版本尚未匯入），回傳空結果並標 `verification: "NOT VERIFIED"`，**不得改用現行條文冒充當時條文**。
3. `effective_basis = 'unknown'` 時，回應須附註生效日未確認。
4. `valid_from` 的來源優先序：官方明載生效日 → 沿革文字所載施行日 → 依中央法規標準法推定（標 default_rule）。

---

## 2. /api/legal/judgments

用途：依案號、法院層級、日期、關鍵詞查裁判、憲法法庭判決、大法官解釋、大法庭裁定、行政函釋。

### 請求
| 參數 | 說明 |
|---|---|
| jurisdiction | 預設 TW |
| doc_type | judgment / judicial_interpretation / constitutional_judgment / grand_chamber_ruling / administrative_interpretation |
| court_level | supreme / supreme_administrative / high / high_administrative / district / constitutional / grand_chamber / disciplinary |
| court_code, case_year, case_code, case_number | 案號組合 |
| date_from, date_to | 裁判日期區間 |
| q | 案由或摘要關鍵詞 |
| cites_statute, cites_article | 查引用某條文的裁判 |
| limit, cursor | 分頁 |

### 回應 data 範例
```json
[{
  "judgment_uid": "TPSM,110,台上,1234,20210101,1",
  "court_name": "最高法院",
  "court_level": "supreme",
  "case_category": "criminal",
  "case_year": 110, "case_code": "台上", "case_number": "1234",
  "decision_date": "2021-01-01",
  "cause": "...",
  "summary": "...",
  "official_url": "...",
  "content_sha256": "...",
  "cited_articles": [{ "statute_code": "C0000001", "article_key": "271" }]
}]
```
（以上案號為格式示意，不是真實案件。）

### 背後資料表與索引
- `ai_lawyer_judgments`：unique (jurisdiction_code, judgment_uid)、`ai_lawyer_judgments_case_idx`、`ai_lawyer_judgments_level_date_idx`（部分索引，排除 is_removed）
- `ai_lawyer_interpretations`：unique (jurisdiction_code, doc_kind, doc_number)
- `ai_lawyer_citations`：`ai_lawyer_citations_to_stat_idx`

### 規則
- `is_removed = true` 的裁判不回傳（RLS policy 也排除）。
- 裁判資料來源（司法院裁判書開放 API）需帳號，且只在每日 00:00–06:00 提供 → 在取得帳號前此端點資料為空，狀態 BLOCKED。
- 須符合個人資料保護規定；不另行整理當事人個資欄位。

---

## 3. /api/legal/research

用途：綜合研究入口。整合條文、歷史版本、裁判、解釋，回傳附來源的研究資料包；**不生成法律意見**（生成屬其他 Bot）。

### 請求
```json
{ "route": "research", "question": "民法第184條", "jurisdiction": "TW", "as_of": null, "include": ["statutes", "judgments", "interpretations"], "limit": 10 }
```
相容：不帶 `route` 且帶 `kind` 的舊請求 → 原 v29 行為。

### 處理流程
1. 解析問題中的法規名稱、條號（可沿用 `dark-star-photo-solve/legal-citation.ts` 的條號解析，支援「之」與「-」）。
2. 法域未明示時，沿用 `identifyLaw` 的判斷；無法判斷則回 `UNKNOWN`，不猜測。
3. 查 `ai_lawyer_*`；若資料庫尚無該資料，可退回 v29 的官方網頁即時查詢，並在 provenance 標 `source: "live_official_fetch"`。
4. 組合結果，每一筆都附 official_url、content_sha256、版本日期。

### 回應
```json
{
  "ok": true,
  "data": {
    "jurisdiction_code": "TW",
    "statutes": [],
    "judgments": [],
    "interpretations": [],
    "applicable_version_note": "as_of 未指定，使用現行版本"
  },
  "provenance": {},
  "verification": "CONFIRMED"
}
```

---

## 4. /api/legal/sentiment

用途：某法規、議題或案件相關的新聞與公開輿論統計。

### 請求
| 參數 | 說明 |
|---|---|
| topic | 議題關鍵字 |
| statute_code | 相關法規 |
| from, to | 時間區間 |
| group_by | day / week / month |
| limit, cursor | 新聞列表分頁 |

### 回應
```json
{
  "ok": true,
  "data": {
    "snapshots": [{ "topic_key": "...", "window_start": "...", "window_end": "...", "item_count": 0, "positive_count": 0, "neutral_count": 0, "negative_count": 0, "method": "...", "method_version": "..." }],
    "news": [{ "title": "...", "summary": "...", "source_name": "...", "source_url": "...", "published_at": "...", "license_name": "..." }]
  }
}
```

### 背後資料表
- `ai_lawyer_news_items`：unique(source_url)、`ai_lawyer_news_items_pub_idx`、GIN topic_tags
- `ai_lawyer_sentiment_snapshots`：unique(jurisdiction_code, topic_key, window_start, window_end, method)

### 規則
- 只回傳標題、摘要、原文連結、來源、時間、授權；不回傳新聞全文（除非 `full_text_allowed`）。
- 輿論統計必須附 `method`；沒有實際計算結果時回傳空陣列，不填估計數字。
- 新聞來源清單與授權尚未確認 → NOT VERIFIED。

---

## 5. 引用與來源追蹤欄位（所有端點共通）
- `official_url`：官方原文連結
- `content_sha256`：內容雜湊
- `source_key` / `provider` / `license_name` / `license_url`：來自 `ai_lawyer_data_sources`
- `import_batch_id`：內部追蹤（不對前端輸出）
- `legacy_*`：對應既有 dark_star_legal_* 或 legal_cases 的 id（不對前端輸出）


---

## 6. Steps 1–3 補充：標準 20 欄位版本帳本與狀態

- 標準版本紀錄存放於 `ai_lawyer_legal_records`（20 欄位），唯讀檢視 `ai_lawyer_legal_records_v`（security_invoker）。
- 資料列的 `verification_status` 只允許：`CONFIRMED`、`NOT VERIFIED`、`REQUIRES REVIEW`、`REJECTED`、`PENDING`。
- 回應外層的 `verification` 欄位也改用同一組 5 種狀態。第一階段草稿曾列出報告用的 `REQUIRES TEST` / `BLOCKED`，這兩個不是資料列狀態。
- 指定日期適用版本：`select * from public.ai_lawyer_legal_record_at(p_source_id, p_as_of, p_citation);`
  - 恰好命中一個版本、該版本為 CONFIRMED、且 `has_transitional_rules = false` → `CONFIRMED`。
  - 其他情況 → `NOT VERIFIED`，並附 reason：AS_OF_DATE_MISSING、NO_EFFECTIVE_VERSION_FOUND、EFFECTIVE_DATE_UNKNOWN、OTHER_VERSION_EFFECTIVE_DATE_UNKNOWN、AMBIGUOUS_EFFECTIVE_VERSION、SOURCE_REQUIRES_REVIEW、TRANSITIONAL_RULES_REQUIRE_REVIEW、TRANSITIONAL_RULES_UNKNOWN、SOURCE_NOT_VERIFIED。
- 同版本不同雜湊：資料庫觸發程序略過插入，寫入 `ai_lawyer_version_conflicts`，原紀錄改為 `REQUIRES REVIEW` / `halted_conflict`。
- 離線核心模組：`modules/ai-lawyer/data/core/versioning-core.mjs`，行為與上述 SQL 規則一致。
