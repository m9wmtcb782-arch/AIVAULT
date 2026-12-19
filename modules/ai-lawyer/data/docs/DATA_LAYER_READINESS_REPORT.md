# AI LAWYER — Bot 02 資料層整合前就緒報告（Wave 8）

> 分支：`feat/ai-lawyer-bot02-data`。本報告只盤點分支上的程式與本機測試結果。
> 線上 Supabase `clcddygkaaqqtsbswgdf` 未寫入、migration 未套用、Edge Function 未部署。
> 狀態只使用 CONFIRMED / NOT VERIFIED / REQUIRES TEST / BLOCKED。

## 1. Bot 02 模組清單與匯出 API

### 1.1 core/
| 檔案 | 匯出 |
|---|---|
| `core/versioning-core.mjs` | `STANDARD_COLUMNS`、`REQUIRED_COLUMNS`、`VERIFICATION_STATUSES`、`INGESTION_STATUSES`、`LICENSE_STATUSES`、`DATA_LAYERS`、`VERIFICATION_TO_PR157`、`AiLawyerDataError`、`isDate`、`isInstant`、`canonicalizeContent`、`sha256Hex`、`contentSha256`、`classifyIncomingVersion`、`appendVersion`、`splitArticles`、`diffStatuteVersions`、`findApplicableVersion`、`validateStandardRecord` |

### 1.2 ingest/
| 檔案 | 匯出 |
|---|---|
| `ingest/moj-statute-parser.mjs` | `cnToInt`、`normalizeArticleNo`、`parseArticleStructure`、`mojDateToIso`、`pcodeFromUrl`、`parseMojLaw`、`findMojLaws` |
| `ingest/standardize-moj.mjs` | `MOJ_SOURCE_KEY`、`deterministicUuid`、`toStandardRecord`、`planIngest` |
| `ingest/effective-date-resolver.mjs` | `EFFECTIVE_DATE_UNKNOWN`、`normalizeHistoryText`、`cnOrArabicToInt`、`rocDateToIso`、`compactDateToIso`、`splitLawHistories`、`resolveHistoryEntry`、`resolveLawEffectiveDate`、`summarizeCoverage` |
| `ingest/dry-run-moj.mjs` | `assertLocalPgTarget`、`loadChLaw`、`buildLawSql` |
| `ingest/incremental-sync-planner.mjs` | `SYNC_ACTIONS`、`SyncPlannerError`、`normalizeSnapshot`、`planIncrementalSync`、`renderSyncReportMarkdown` |
| `ingest/apply-incremental-dry-run.mjs` | `assertLocalPgTarget`、`buildApplySql`、`runCli`（CLI，只允許本機 Unix socket） |

### 1.3 parsers/
| 檔案 | 匯出 |
|---|---|
| `parsers/judgment-parser.mjs` | `JUDICIAL_SCRAPING_STATUS`（BLOCKED）、`JUDICIAL_OPEN_DATA_FIELDS`、`rocDateToIso`、`normalizeCaseNo`、`extractCitedStatutes`、`parseJudgmentText`、`parseJudicialOpenData`、`parseUploadedTxt`、`extractPdfText`、`parseUploadedPdf` |

### 1.4 query/
| 檔案 | 匯出 |
|---|---|
| `query/statute-search.mjs` | `numeralToInt`、`intToCnNumeral`、`parseArticleReference`、`normalizeArticleReference`、`splitStatuteQuery`、`searchStatutes(query, data, options)`、`diffStatuteVersions`、`verifyStatuteCitation(query, records, options)`（非 TW 法域未建庫時回 `JURISDICTION_NOT_INDEXED`） |
| `query/judgment-search.mjs` | `JUDICIAL_SOURCE_STATUS`、`normalizeJudgmentCaseNo`、`searchJudgments(records, filters)` |

### 1.5 case-memory/
| 檔案 | 匯出 |
|---|---|
| `case-memory/case-memory-store.mjs` | `EVIDENCE_TIERS`、`DEBATE_ROUND_NAMES`、`EXECUTION_STATUSES`、`VERIFICATION_STATUSES`、`CONFIDENTIALITY_LEVELS`、`CaseMemoryError`、`assertLocalPgTarget`、`REASONING_SNAPSHOT_VERSION`、`canonicalJson`、`computeSnapshotSha256`、`verifyReasoningAuditSnapshot`、`createInMemoryCaseMemoryStore()`、`createLocalPgCaseMemoryStore(env)`。store 方法：案件、事實、證據（三層）、六輪攻防、引用稽核、不可變推理稽核快照、`searchCaseMemory(user_id, case_id, query)` |

### 1.6 live-research/
| 檔案 | 匯出 |
|---|---|
| `live-research/public-research-store.mjs` | `LAYER2`、`LAYER2_ALLOWED_VERIFICATION`、`LAYER2_DOCUMENT_TYPES`、`PublicResearchError`、`assertSafePublicQuery`、`packageLayer2Record`、`createPublicResearchStore`、`assertLocalPgTarget`、`createLocalPgPublicResearchStore` |

### 1.7 provenance/
| 檔案 | 匯出 |
|---|---|
| `provenance/provenance-manifest.mjs` | `MANIFEST_VERSION`、`VERIFICATION_STATUSES`、`EVIDENCE_TIERS`、`ProvenanceError`、`computeManifestSha256`、`buildProvenanceManifest`、`verifyProvenanceManifest` |

### 1.8 edge-functions-draft/（草稿，從未部署）
| 檔案 | 匯出 |
|---|---|
| `legal-research/route-handler.mjs` | `LEGAL_ROUTES`、`ROUTE_META`、`PROVISIONAL_ROUTES`、`VERIFICATION_STATUSES`、`AI_DISCLOSURE`、`extractArticleKey`、`isIsoDate`、`inHalfOpenInterval`、`detectRoute`、`isSchemaMissingError`、`dispatchLegalRoute({ method, url, body, authHeader }, deps)`、`bindCaseMemoryForUser`。deps 可注入 `db`、`getUser`、`publicResearchStore`、`caseMemoryStore`、`reasoningHandler`、`supabaseStore` |
| `legal-research/supabase-store-adapter.mjs` | `SupabaseStoreAdapterError`、`mapSupabaseError`、`createSupabaseStoreAdapter({ publicClient, authedClient, userId \| getUserId })` |
| `legal-research/index.ts` | Deno.serve 進入點；沒有 `route` 時走 v29 流程；有 `route` 時以 `SUPABASE_URL` / `SUPABASE_ANON_KEY`（`Deno.env.get`）建立帶呼叫者 JWT 的用戶端與 `supabaseStore`，可由 `globalThis.__AI_LAWYER_LEGAL_RESEARCH_DEPS__` 注入測試替身 |
| `dark-star-legal-ingest/ai-lawyer-ingest-handler.mjs` | `AI_LAWYER_MODES`、`STANDARD_COLUMNS`、`VERIFICATION_STATUSES`、`INGESTION_STATUSES`、`LICENSE_STATUSES`、`MAX_BATCH_ITEMS`、`detectIngestMode`、`sha256Hex`、`canonicalizeContent`、`validateStandardRecord`、`handleAiLawyerIngest` |

## 2. Migration 清單

| 檔案 | 用途 |
|---|---|
| `000_preflight_readonly_check.sql` | 唯讀健康檢查（只有 SELECT；pglast 確認 7 個陳述式全部是 SelectStmt） |
| `001_ai_lawyer_schema_extension.{up,down}.sql` | 第一、二層資料表、標準 20 欄位紀錄、衝突與不可變觸發程序 |
| `002_ai_lawyer_search_indexes.{up,down}.sql` | 搜尋索引 |
| `003_ai_lawyer_case_memory.{up,down}.sql` | 第三層案件記憶與 RLS |
| `004_ai_lawyer_reasoning_audit_snapshots.{up,down}.sql` | 不可變推理稽核快照 |

本機 PostgreSQL 17.12 實測（CONFIRMED）：

| 項目 | 數值 |
|---|---:|
| 套用 001–004 後 `ai_lawyer_*` 資料表 | 21（全部啟用 RLS） |
| `ai_lawyer_*` view | 3 |
| `ai_lawyer_*` 函式 | 8 |
| 索引（`pg_indexes`，含主鍵與唯一索引） | 105 |
| RLS 政策（`pg_policies`） | 32 |
| 觸發程序（不含內部觸發程序） | 6 |

- 套用順序：000（唯讀）→ 001 → 002 → 003 → 004 → 000（唯讀複查）。
- 回滾順序：004 → 003 → 002 → 001。回滾後 000 顯示 `CLEAN_BEFORE_001`（CONFIRMED）。
- 000 套用前結果：`ai_lawyer_*` 資料表 0、view 0、函式 0，`CLEAN_BEFORE_001`；套用後：21 / 3 / 8，`AI_LAWYER_OBJECTS_PRESENT`（CONFIRMED，本機）。

## 3. 六法本機容量量測（詳見 `SIX_CODES_CAPACITY_REPORT.md`）

| 項目 | 數值 | 狀態 |
|---|---:|---|
| 六法匯入後資料庫增加 | +10.898 MB（11,427,840 bytes） | CONFIRMED（本機 PG 17.12） |
| 六法條文數 | 3,647 條（另有章節標題 325，共 3,972 列） | CONFIRMED |
| 每條平均 | 約 3,133 bytes（資料庫增量 ÷ 3,647） | CONFIRMED（本機） |
| 全部法律 47,385 條推估 | 約 +141.6 MB | REQUIRES TEST |
| 全部命令 174,850 條推估 | 約 +522.5 MB | REQUIRES TEST |
| 法律＋命令 222,235 條推估 | 約 +664.1 MB；加上線上基準 1,583.9 MB 約 2,248 MB | REQUIRES TEST |

線性外推沒有實際匯入全部法規或命令，且未包含歷史版本、裁判、新聞與案件記憶。

## 4. 驗收條件對照（15 項）

**編號來源：** Bot 03 分支 `origin/feat/ai-lawyer-bot03-reasoning` 的 `tests/ai-lawyer-reasoning/wave6-voice-evidence-acceptance.test.mjs` 定義 `ACCEPTANCE_CRITERIA_15`：第 1–10 項取自 `AI-LAWYER-THREE-LAYER-ARCHITECTURE.md` 第 9 章，第 11–15 項取自 `AI-LAWYER-IMPLEMENTATION-PLAN.md` 第 10 章中不重複的 5 項（CONFIRMED，唯讀檢視）。下表編號與之一致。

| # | 來源 | 驗收條件 | Bot 02 資料層狀態 | 證據 |
|---|---|---|---|---|
| 1 | arch §9-1 | 同一法條可查不同歷史版本，舊版本正文 hash 不變 | CONFIRMED（本機） | `ai_lawyer_legal_records` 不可變觸發程序；版本衝突測試；`diffStatuteVersions` |
| 2 | arch §9-2 | 依案件日期呈現可能適用版本，指出過渡條款／日期不明 | CONFIRMED（規則層）／REQUIRES TEST（真實生效日） | 半開區間 `[effective_from, effective_to)`；六法 `effective_from` 保持 null；`effective-date-resolver` 保守處理 |
| 3 | arch §9-3 | 法律結論附 source_id、version_id、effective date、retrieved_at、verification_status | CONFIRMED（資料欄位） | 標準 20 欄位紀錄、`ai_lawyer_legal_records_v` |
| 4 | arch §9-4 | 新聞／輿論永遠與法源、證據分區呈現 | CONFIRMED（資料層） | 第二層 `layer = LIVE_RESEARCH`、`full_text_allowed = false`、不得 CONFIRMED |
| 5 | arch §9-5 | 不同案件的使用者無法互相讀取案件記憶、證據或媒體 | CONFIRMED（本機 PG 17.12） | RLS；Wave 7 兩位使用者跨案件、跨使用者 0 洩漏 |
| 6 | arch §9-6 | 更正案件陳述後仍可追溯原始紀錄與更正原因 | CONFIRMED（本機） | `ai_lawyer_case_facts` 以 `supersedes_item_id`、`correction_reason` 追加，不覆蓋 |
| 7 | arch §9-7 | 12 個引擎可取得同一份 provenance manifest，揭露缺漏與不利事實 | CONFIRMED（清單產生與驗證）／REQUIRES TEST（12 引擎實際取用） | `provenance-manifest.mjs` 與測試 |
| 8 | arch §9-8 | 沒有真實來源、模型或授權時明確回報 NOT VERIFIED／BLOCKED | CONFIRMED | 裁判搜尋無結果回 NOT VERIFIED + `judicial_source_status: BLOCKED`；非 TW 回 `JURISDICTION_NOT_INDEXED` |
| 9 | arch §9-9 | 語音、影像、3D 化身、即時搜尋、正式資料匯入分別驗收 | REQUIRES TEST | 屬 Bot 03／Bot 04 與正式部署範圍；正式匯入未執行 |
| 10 | arch §9-10 | 資料庫變更提供可回復方案；未經容量、授權及 RLS 檢查不執行大規模匯入 | CONFIRMED（down 檔、000 唯讀檢查、容量報告） | 001–004 down；本機 000 → up → 000 → down → 000 驗證 |
| 11 | plan §10 | 事實辨識：客戶陳述、文件記載、AI 推論三者分開 | NOT VERIFIED | 屬 Bot 03 範圍（`provenance-tagger`）；資料層提供事實版本與證據三層 |
| 12 | plan §10 | 攻防：至少提供一項最強反方論點及其證據／法源依據 | NOT VERIFIED | Bot 03 範圍 |
| 13 | plan §10 | 文件：所有引文可點回來源；未知事實以待填欄位呈現，不得自行補造 | CONFIRMED（資料層）／REQUIRES TEST（文件產生） | 資料層不捏造；引用驗證找不到來源時回 NOT VERIFIED |
| 14 | plan §10 | 即時語音：雙向音訊、可打斷、轉錄、錯誤恢復、權限拒絕提示 | NOT VERIFIED | Bot 04 範圍 |
| 15 | plan §10 | 零支出檢查：無付費服務啟用、無付費 API 呼叫、無超額計費風險未披露 | CONFIRMED | 本分支未呼叫付費 API |

施工計畫第 10 章其餘條列（多用戶案件隔離、法律引用、數字人、iPhone Safari 與桌面分開測試）已分別涵蓋於第 5、3、9 項。

## 5. 剩餘阻礙與需開創者核准事項

| 項目 | 狀態 | 說明 |
|---|---|---|
| 第一基地正式套用 001–004 | BLOCKED（待開創者核准） | 套用前先執行 000 唯讀檢查 |
| Edge Function 草稿部署 | BLOCKED（待開創者核准） | 第一基地 Edge Function 數量已達上限，只能更新既有函式；草稿從未部署 |
| 司法院裁判書開放資料帳號 | BLOCKED | 自動抓取被防護機制擋下；API 需申請帳號且限 00:00–06:00 |
| 生效日公報核對 | REQUIRES TEST | 六法 effective_from 保持未知，需逐條核對總統府公報 |
| supabaseStore 在真實 Supabase／PostgREST 的行為 | REQUIRES TEST | 目前只用 Mock Supabase Client 與 Deno.serve 攔截測試 |
| 第二層新聞／輿情授權 | NOT VERIFIED | 預設 `LICENSE_REVIEW_REQUIRED` |
