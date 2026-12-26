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

## 6. Wave 9 新增模組

| 檔案 | 匯出 | 說明 |
|---|---|---|
| `ingestion/batch-ingest-plan-generator.mjs` | `BYTES_PER_ARTICLE`、`ESTIMATION_BASIS`、`DEFAULT_MAX_ROWS_PER_BATCH`、`GATE_LIMIT_MB`、`PREFLIGHT_SQL`、`BATCH1_NAMES`、`BATCH2_NAMES`、`loadChLawFile`、`generateMojBatchIngestPlan({ laws, max_rows_per_batch, current_db_size_mb, gate_limit_mb, source_sha256 })`、CLI（`--chlaw`、`--max-rows`、`--current-db-mb`、`--json-out`） | 只產生離線 dry-run 計畫，不寫任何資料庫；需開創者核准後才可實際匯入 |
| `case-memory/case-privacy-lifecycle.mjs` | `CasePrivacyError`、`createCasePrivacyLifecycle({ store, env })` → `exportCaseRecord({ user_id, case_id, generated_at, layer1_records, layer2_records })`、`deleteCaseCascade({ user_id, case_id, confirm_case_id })` | 支援記憶體與本機 PG 17.12 store；PG 以 authenticated + `request.jwt.claim.sub` 執行，RLS 生效 |

### 6.1 分批匯入計畫（真實 ChLaw.json，CONFIRMED）

| 批次 | 法規數 | 條文數 | 估計資料列 | 估計增加 | 子批次（上限 5,000 列） |
|---|---:|---:|---:|---:|---:|
| Batch 1：核心六法 + 高頻法規 | 13 | 4,700 | 5,167 | 14.043 MB | 2 |
| Batch 2：訴訟程序與特別法 | 10 | 1,595 | 1,786 | 4.766 MB | 1 |
| Batch 3：其餘現行法規 | 1,006 | 34,667 | 40,873 | 103.580 MB | 9 |
| 合計 | 1,029 | 40,962 | | | |

- ChLaw.json 共 1,351 部；廢止（LawAbandonNote 非空）322 部不列入 Batch 3。1,029 + 322 = 1,351。
- 所有 pcode 皆取自 ChLaw.json 的 LawURL；指定法規名稱全部找到（`missing_named_laws` 為空）。
- 估計值依 `empirical_local_pg17_six_codes_3133B_per_article`，`estimate_status: REQUIRES TEST`。
- 以線上基準 1,583.9 MB 起算，全部完成後推估約 1,706 MB，`GATE_PASS`；模擬目前資料庫為 4.5 GB − 10 MB 時，`overall_gate_status: GATE_BLOCKED`，CLI 結束碼 4（CONFIRMED）。

### 6.2 案件匯出與串聯刪除（本機 PG 17.12，CONFIRMED，附限制）

- 匯出限定 (user_id, case_id)，包含案件資料、時間軸、事實、證據（保留三層並標記未確認 OCR）、攻防輪次、引用稽核、推理稽核快照，並附通過驗證的 `provenance-manifest-v1`；相同輸入的 `manifest_sha256` 相同。
- 跨使用者或不存在的案件：匯出與刪除皆回 403 `CASE_NOT_FOUND_OR_FORBIDDEN`。`confirm_case_id` 不符時回 `CONFIRM_CASE_ID_MISMATCH`，不刪除。
- 刪除 userA 的無快照案件後，userA 的其他案件、userB 的案件、公開法律資料表（`ai_lawyer_legal_records`、`ai_lawyer_statute_versions`、`ai_lawyer_statutes`、`dark_star_legal_*`、`ai_lawyer_data_sources`）筆數完全不變。
- **限制（BLOCKED）：** 004 的 `ai_lawyer_reasoning_audit_snapshots` 為不可變（BEFORE DELETE 觸發器），且外鍵 `(case_id, user_id)` 為 `ON DELETE RESTRICT`。案件若有推理稽核快照，資料庫會拒絕刪除該案件；模組如實回 409 `CASE_DELETE_BLOCKED_BY_IMMUTABLE_AUDIT_SNAPSHOTS`，刪除 0 列，不停用觸發器或 RLS。若要讓這類案件可刪除，需要新的 migration 調整快照的刪除規則，屬 schema 變更，需開創者決定與核准。

## 7. Bot 02 ↔ Bot 03 跨團隊簽章驗證（唯讀）

- Bot 03 分支：`origin/feat/ai-lawyer-bot03-reasoning`，commit `a26d61caf1154ef30f0fab355cee9215e76d332f`（CONFIRMED）。
- 方式：`git fetch` 後以 `git archive` 取出 `modules/ai-lawyer` 到 `/tmp/bot03-sig-check-*`，測試後刪除；沒有合併 Bot 03 分支。
- Bot 03 的 `modules/ai-lawyer/reasoning/adapters/bot02-delegate-adapter.mjs` 不呼叫 `route-handler.mjs` 或 `supabase-store-adapter.mjs`，而是直接注入 Bot 02 的 `statute-search`、`judgment-parser`、`judgment-search`、`case-memory-store` 模組。

| Bot 03 呼叫 | Bot 02 對應 | 結果 |
|---|---|---|
| `createBot02DataLayerDelegates(deps, options)` → `{ statutes, judgments, research }`，每個為 `async ({ body, query })` | — | CONFIRMED：回傳 `{ status: 200, data, sources[], verification_status, execution_status }` |
| `ss.searchStatutes(q, data, { jurisdiction })` | `searchStatutes(query, data, options)` | CONFIRMED |
| `ss.verifyStatuteCitation(q, records, { as_of_date, jurisdiction })` | `verifyStatuteCitation(query, records, options)` | CONFIRMED |
| `js.searchJudgments(pool, filters)`，讀 `items ?? results`、`verification_status`、`reason` | `searchJudgments(records, filters)` | CONFIRMED；JP 法域回 `JURISDICTION_NOT_INDEXED`，`judicial_source_status: BLOCKED` |
| `jp.parseUploadedTxt` / `parseJudicialOpenData` / `parseJudgmentText` | `judgment-parser.mjs` | CONFIRMED：函式存在 |
| `store.searchCaseMemory(userId, caseId, q)`，讀 `results ?? items` | `searchCaseMemory(user_id, case_id, query)` | CONFIRMED；research 帶入 (UA, case) 得 5 筆；B 查 A 的案件得 0 筆 |
| `store.listFacts(userId, caseId)` / `listEvidence(userId, caseId)` | 同名方法 | CONFIRMED：B 以 A 的 case_id 呼叫時丟出 `CASE_NOT_FOUND_OR_FORBIDDEN`，0 洩漏 |
| `createBot02KnowledgeProviders` → `fixedKnowledgeProvider.queryFixed`、`caseMemoryProvider.loadCaseMemory` | — | CONFIRMED；未提供 user_id 且無 `options.userId` 時丟出 `CASE_MEMORY_USER_ID_REQUIRED` |

注意事項（不影響簽章相容）：
- `research` 委派與 `loadCaseMemory` 會採用請求中的 `body.user_id`／`q.user_id`（或 `options.userId`）。呼叫端必須確保這些值來自已驗證的 JWT，不可直接信任用戶端輸入。Bot 02 的 route-handler 則只使用 `getUser` 驗證後的使用者 id。
- `supabase-store-adapter.mjs` 的方法（`searchStatutes`、`verifyCitation`、`searchJudgments`、`searchLayer2`、`searchCaseMemory`、`listEvidence`、`probeCaseMemorySchema`）目前沒有被 Bot 03 轉接器呼叫；兩者之間的整合方式 REQUIRES TEST。

## 8. Wave 10：費用條文 SSOT 與 Bot 03 reasoning bridge 反向驗證

### 8.1 `data/ai-lawyer/verified-fee-statutes-snapshot.json`（Wave 10 時為 5 條、6,455 bytes；Wave 14 擴充為 7 條，見 12.1）

- 來源：本機全國法規資料庫 `ChLaw.json`，UpdateDate `2026/12/11 上午 12:00:00`，授權 OGDL 1.0，來源檔 SHA-256 `42402269250e87bac5a65b981f469e4fd897ebdc7a28ea57c498521fab02894d`。條文為逐字原文，僅將 CRLF 正規化為 LF。
- 擷取與驗證工具：`modules/ai-lawyer/data/ingest/fee-statutes-snapshot.mjs`（`extractFeeStatutesSnapshot`、`verifyFeeStatutesSnapshot`、CLI）。
- `snapshot_sha256`：Wave 10 為 `7b37cde265f481d535914adb54a81c96ef70b6135748cd2b1b925c828f6444b1`；Wave 14 擴充後為 `52150891890e16eaded428763ba2371e622e51c1ba8c19b167ab01b97e5c`
- 與本機 ChLaw.json 逐字比對（文字、pcode、LawModifiedDate）：CONFIRMED。與總統府公報原文比對：NOT VERIFIED（快照 `verification_status: "NOT VERIFIED"`）。

| 條文 | pcode | LawModifiedDate | content_sha256 |
|---|---|---|---|
| 民事訴訟法第 77-13 條 | B0010001 | 20231129 | `582a07f30e52f84035c35dab380863e759d03c9756cf01bbfb4738cdfd1acfc5` |
| 民事訴訟法第 77-16 條 | B0010001 | 20231129 | `fcbceafcf1414786f7b1c32f77a2d99fcdd54a7cc643a0ea2c6d34e4e023e258` |
| 民事訴訟法第 77-19 條 | B0010001 | 20231129 | `a1944440be216707b61a6943ea0a6a0b75cf26fa8518b0d0ba57d33b24aedcee` |
| 民事訴訟法第 77-20 條 | B0010001 | 20231129 | `9f6a0ca8c1697576dea7c992fc8a403be14ca60b6690e83d5779339e7ddb27c0` |
| 強制執行法第 28-2 條 | B0010004 | 20190529 | `7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1` |
| 民事訴訟法第 77-14 條（Wave 14 新增） | B0010001 | 20231129 | `373fffbb881556b566648d08c45edba66f4c858f630c3109486dd5ff0217d9e1` |
| 強制執行法第 28-3 條（Wave 14 新增；內容為發給憑證之執行費，非財產案件執行費在第 28-2 條第 3 項） | B0010004 | 20190529 | `8b46ece84a07028ef483b25b009ee73babfd919c075d800ecb4f57aee6f95245` |

民事訴訟法第 77-20 條逐字原文：

> 因財產權事件聲請調解，其標的之金額或價額未滿新臺幣十萬元者，免徵聲請費；十萬元以上，未滿一百萬元者，徵收一千元；一百萬元以上，未滿五百萬元者，徵收二千元；五百萬元以上，未滿一千萬元者，徵收三千元；一千萬元以上者，徵收五千元。非因財產權而聲請調解者，免徵聲請費。
> 調解不成立後三十日內起訴者，當事人應繳之裁判費，得以其所繳調解之聲請費扣抵之。

### 8.2 Deno：Bot 03 `createEdgeFunctionReasoningHandler` 注入 Bot 02 `legal-research` 草稿

- Bot 03 分支 `origin/feat/ai-lawyer-bot03-reasoning`，commit `59c209cd9887d4be6135b972de2718b04d2f2bf4`（Wave 14；CONFIRMED）。以 `git archive` 唯讀取出，沒有合併；暫存目錄測試後刪除。
- 測試：`modules/ai-lawyer/data/tests/wave10-fee-ssot-and-bridge.test.mjs` 與 Deno harness `wave10-bridge-harness.ts.txt`。Supabase 以 mock client 模擬（含 RLS 依 JWT 使用者過濾），沒有連線線上 Supabase。

| 檢查項目 | 結果 |
|---|---|
| 11 條路由正常請求 | CONFIRMED：intake、case-analysis、evidence、opponent-analysis、strategy、documents、voice-session、research、statutes、judgments、sentiment 皆回 200 |
| 7 條需登入路由未登入 | CONFIRMED：皆 401 |
| body 偽造 `user_id` | CONFIRMED：7 條皆 403 `FORBIDDEN_CASE_ACCESS`，且不呼叫 reasoningHandler |
| 跨使用者存取他人案件 | CONFIRMED：7 條皆 403 `CASE_NOT_FOUND_OR_FORBIDDEN`，回應不含他人資料 |
| JWT 使用者優先 | CONFIRMED：bridge 收到的 `ctx.user.id` 與 `bridge.authenticated_user_id` 皆為已驗證 JWT 使用者 |
| 資料表不存在 | CONFIRMED：11 條皆 503 `SCHEMA_NOT_READY` |
| 公開搜尋含機密 | CONFIRMED：research、sentiment 帶入身分證字號格式查詢回 400 `CONFIDENTIAL_IN_PUBLIC_SEARCH` |
| 無 `route` 的舊請求 | CONFIRMED：5 種請求的狀態碼與回應內容與 v29 備份完全相同 |

備註：公開路由 `sentiment` 若帶 `user_id` 會回 200（該欄位不被使用，也不作為身分依據）；需登入路由才會對偽造 `user_id` 回 403。

## 9. Wave 11：時效／程序期間條文 SSOT 與步驟 4 本機預演

### 9.1 `data/ai-lawyer/verified-period-statutes-snapshot.json`（Wave 11 時為 10 條、9,527 bytes；Wave 13 擴充為 12 條，見 11.1）

- 來源：本機全國法規資料庫 `ChLaw.json`，UpdateDate `2026/12/11 上午 12:00:00`，授權 OGDL 1.0，來源檔 SHA-256 `42402269250e87bac5a65b981f469e4fd897ebdc7a28ea57c498521fab02894d`。條文為逐字原文，僅將 CRLF 正規化為 LF。
- 擷取與驗證工具：`modules/ai-lawyer/data/ingest/period-statutes-snapshot.mjs`（`extractPeriodStatutesSnapshot`、`verifyPeriodStatutesSnapshot`、CLI）。
- `snapshot_sha256`：Wave 11 為 `9ca37b84804c17f7ec2b201c36d127b5ffd2b13820f6bc91c60ae1bc601e785d`；Wave 13 擴充後為 `e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2`
- 與本機 ChLaw.json 逐字比對（文字、pcode、LawModifiedDate）及重新擷取一致性：CONFIRMED。與總統府公報原文比對：NOT VERIFIED（快照與每條 `verification_status: "NOT VERIFIED"`）。

| 條文 | pcode | LawModifiedDate | content_sha256 |
|---|---|---|---|
| 民法第 125 條 | B0000001 | 20260817 | `c7861e08ff8c6854bb95281afaa6b5438698d15db5e70fb194ccda925c3f650a` |
| 民法第 126 條 | B0000001 | 20260817 | `8aff67f8eaeda9514f47486c17190b76dbc3aa12985bd2a50700d73d4e895139` |
| 民法第 127 條 | B0000001 | 20260817 | `e09c0077e777bbd019341b1792da3a14ef3f8946e3f562fc029055a85e370736` |
| 民法第 197 條 | B0000001 | 20260817 | `8aeb25a52919b20a6b6c629f496e113f96d780a26b58ee46655dcf7516974d93` |
| 民事訴訟法第 440 條 | B0010001 | 20231129 | `a3fde28f8ab71f82603cbfcb8175c3d4c093eac78eecbdfbf157acf0219808a6` |
| 民事訴訟法第 516 條 | B0010001 | 20231129 | `e94a78987b69bec9c0363fc15a3e8fe6f6dd7a0b14a0360838bbdf9a80d3fbcf` |
| 刑事訴訟法第 237 條 | C0010001 | 20260513 | `3c97d78ed8c73163f8863b0302f88ac3c1eda63d7411f2687826d646d1055687` |
| 刑事訴訟法第 349 條 | C0010001 | 20260513 | `53440837a28817cf7d6572458e08524c5b32cf23829a894b69969dd4070f9cb5` |
| 訴願法第 14 條 | A0030020 | 20120627 | `d01e2d577115f3d70e78eff03525226bf7d2501235186898e2e053e61e2dfa0b` |
| 行政訴訟法第 106 條 | A0030154 | 20220622 | `4089587ea2124ef00c79f87f0b05695e2764c13c90f96e451465347f8498a233` |
| 民事訴訟法第 487 條（Wave 13 新增） | B0010001 | 20231129 | `a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050` |
| 刑事訴訟法第 406 條（Wave 13 新增） | C0010001 | 20260513 | `eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48` |

### 9.2 `modules/ai-lawyer/data/ops/step4-local-rehearsal.mjs`（本機 PG 17.12）

- 只允許本機 Unix socket 目錄、空 host、`localhost`、`127.0.0.1`；`supabase.co`、`pooler.supabase.com`、`clcddygkaaqqtsbswgdf` 與其他遠端主機一律拒絕，輸出 `REMOTE_DATABASE_FORBIDDEN`，CLI 結束碼 3（CONFIRMED，測試）。
- 在臨時資料庫（以本機 `ai_lawyer_chain` 為 template，含 `auth.uid()` 與 `dark_star_legal_*`）執行，結束後刪除，沒有殘留（CONFIRMED）。
- 2026-12-26 09:07（台北時間）CLI 實測：`overall_status: "PASS"`，7/7 階段通過，總耗時 3,216 ms，server_version `17.12 (Debian 17.12-0+deb13u1)`。

| 階段 | 結果 | 耗時 |
|---|---|---:|
| 1. 000 唯讀健康檢查 | CONFIRMED：`CLEAN_BEFORE_001`，ai_lawyer_* 資料表 0、view 0、函式 0，容量 OK | 69 ms |
| 2. 001 → 004 up | CONFIRMED：21 張資料表全部啟用 RLS、3 個 view、8 個函式、32 條 RLS 政策 | 249 ms |
| 3. 抽樣匯入六法（真實 ChLaw.json） | CONFIRMED：法規 6、版本 6、條文 3,972、標準紀錄 6、衝突 0 | 1,481 ms |
| 4. 查詢與雙使用者 RLS | CONFIRMED：民法第 125 條 content_sha256 與 9.1 相同；`ai_lawyer_current_articles_v` 3,647 列；以 `authenticated` 執行，userA 只看到自己 1 件案件，userB 看到 userA 的案件 0、事實 0，反向亦為 0；userB 寫入 userA 案件被 RLS 拒絕 | 644 ms |
| 5. 模擬 SHA-256 衝突 | CONFIRMED：`ai_lawyer_version_conflicts` 記錄 1 筆 `SAME_VERSION_HASH_MISMATCH / HALTED_VERSION_CONFLICT`；新內容以 `QUARANTINED` 保存；既有紀錄的 record_id、content_sha256、內容 md5 前後相同；決策 `HALT_ON_SHA256_CONFLICT` | 222 ms |
| 6. 004 → 001 down | CONFIRMED：ai_lawyer_* 資料表 0、view 0、函式 0 | 204 ms |
| 7. 000 回退後複查 | CONFIRMED：`CLEAN_BEFORE_001`；`dark_star_legal_*` 物件 8 個保留 | 105 ms |

限制（誠實標註）：
- 第 5 階段的既有紀錄是已匯入（`ingestion_status = INGESTED`、`record_status = ACTIVE`），但其 `verification_status` 為 `PENDING`，不是 `CONFIRMED`；預演證明既有紀錄未被覆寫，但「CONFIRMED 紀錄」情境本身 NOT VERIFIED。
- 第 5 階段的「停機」是預演腳本依未解決衝突數做出的 `HALT_ON_SHA256_CONFLICT` 決策；資料庫 trigger 負責記錄衝突並隔離新內容。正式匯入流程是否在衝突時中止整批：REQUIRES TEST。
- 本預演只在本機 PostgreSQL 17.12 執行；正式 Supabase 上的步驟 4：REQUIRES TEST（需開創者核准）。


## 10. Wave 12：CONFIRMED 紀錄衝突驗證與本機分批匯入中途停機

### 10.1 CONFIRMED 紀錄的同版本 SHA-256 衝突（本機 PG 17.12，CONFIRMED）

- 001 的更新 trigger 只保護內容、雜湊、版本識別、生效起始日等欄位；verification_status、verified_at、verified_by 可以更新。因此預演先以一般 UPDATE 把既有紀錄從 PENDING 提升為 CONFIRMED（需同時填 verified_at、verified_by，符合 confirmed 檢查條件），沒有停用任何 trigger 或 RLS。verified_by 使用本機預演標記，不代表正式人工審核。
- 步驟 4 預演第 5 階段結果：
  - 衝突前既有紀錄 verification_status = CONFIRMED：CONFIRMED。
  - 送入同版本不同內容：ai_lawyer_version_conflicts 記錄 SAME_VERSION_HASH_MISMATCH / HALTED_VERSION_CONFLICT；新內容以 QUARANTINED / HALTED_VERSION_CONFLICT 隔離保存：CONFIRMED。
  - 原 CONFIRMED 紀錄的 record_id、verification_status（仍為 CONFIRMED）、content_sha256、md5(content_text) 前後完全相同：CONFIRMED。

### 10.2 modules/ai-lawyer/data/ingestion/batch-ingest-runner-local.mjs（本機 PG 17.12）

- 只允許本機目標；supabase.co、pooler.supabase.com、clcddygkaaqqtsbswgdf 與其他遠端主機回 REMOTE_DATABASE_FORBIDDEN，CLI 結束碼 3（CONFIRMED）。
- 接受 batch_1 計畫（batch-ingest-plan-generator）或指定法規清單與 ingestion_run_id，逐部寫入並各自提交；每部寫入後檢查衝突。
- 正常 Batch 1（真實 ChLaw.json，13 部法規）：status COMPLETED，寫入 13 部，法規 13、標準紀錄 13、衝突 0（CONFIRMED）。
- 中途衝突情境：先前 run 先匯入民法並提升為 CONFIRMED；本次 run 執行 Batch 1，處理 3 部後（民法為相同雜湊重複，記為 SKIPPED_DUPLICATE；中華民國刑法、民事訴訟法寫入）注入一筆民法同版本不同雜湊紀錄：
  - status STOPPED_ON_CONFLICT，processed_before_conflict = 3，skipped_after_conflict = 10，後續 10 部寫入數 0（CONFIRMED）。
  - 衝突對象為先前 run 的 CONFIRMED 民法紀錄，其 record_id、verification_status、content_sha256、record_status、md5 與 ingestion_run_id 前後相同（CONFIRMED）。
  - 衝突稽核列與 QUARANTINED 隔離副本在清理前後數量相同（CONFIRMED）。
- ingestion_run_id 清理（cleanupByIngestionRunId）：
  - 001 的 append-only 刪除 trigger 禁止刪除 ai_lawyer_legal_records。執行器在交易內嘗試刪除，被 AI_LAWYER_APPEND_ONLY 拒絕並回滾該嘗試；沒有停用 trigger（CONFIRMED）。
  - 依 trigger 的建議，改把本次 run 新寫入且為 ACTIVE 的 2 筆標準紀錄改為 record_status = RETRACTED（搜尋檢視排除 RETRACTED）。因此標準紀錄是「標記撤銷」而非實體刪除。
  - 本次 run 建立的條文 1,333 列、版本 2 列、法規主檔 2 列實體刪除；本次 import batch 標記 cancelled。清理後只剩先前 run 的民法（CONFIRMED）。
- 限制：RETRACTED 紀錄仍保留在帳本中（append-only 設計）；若未來需要實體清除，須由開創者決定是否修改 001，目前不做。正式 Supabase 上的分批匯入：REQUIRES TEST（需開創者核准）。


## 11. Wave 13：抗告期間條文擴充與 legal-research 環境變數邊界

### 11.1 時效／程序期間 SSOT 擴充為 12 條（更新 9.1）

- 9.1 的快照已由 10 條擴充為 12 條，新增《民事訴訟法》第 487 條與《刑事訴訟法》第 406 條（抗告十日）。原 10 條內容逐字不變（CONFIRMED）。
- 檔案大小 10,914 bytes。新的 snapshot_sha256：e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2（舊值 9ca37b84…785d 已失效）。
- 與本機 ChLaw.json 逐字比對與重新擷取一致性：CONFIRMED。與總統府公報原文比對：NOT VERIFIED。

| 條文 | pcode | LawModifiedDate | content_sha256 |
|---|---|---|---|
| 民事訴訟法第 487 條 | B0010001 | 20231129 | a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050 |
| 刑事訴訟法第 406 條 | C0010001 | 20260513 | eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48 |

- 民事訴訟法第 487 條逐字：提起抗告，應於裁定送達後十日之不變期間內為之。但送達前之抗告，亦有效力。
- 刑事訴訟法第 406 條逐字：抗告期間，除有特別規定外，為十日，自送達裁定後起算。但裁定經宣示者，宣示後送達前之抗告，亦有效力。

### 11.2 legal-research 草稿的環境變數稽核（CONFIRMED）

- 靜態：modules/ai-lawyer/data/edge-functions-draft/legal-research/index.ts 只有 2 處 Deno.env.get，分別是 SUPABASE_URL（第 122 行）與 SUPABASE_ANON_KEY（第 123 行）。route-handler.mjs 與 supabase-store-adapter.mjs 沒有任何環境變數讀取。三個檔案都沒有出現 GROK_API_KEY、XAI_API_KEY、KLING_API_KEY、OPENAI_API_KEY、ANTHROPIC_API_KEY、SUPABASE_SERVICE_ROLE_KEY。
- v29 備份 data/ai-lawyer/edge-function-backups/legal-research-v29/index.ts 沒有任何 Deno.env 讀取（0 處）。
- 範圍外但誠實列出：dark-star-legal-ingest 草稿會讀 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY、AI_LAWYER_INGEST_ADMIN_TOKEN；v30 備份會讀 SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY。這是匯入函式，不在本次 legal-research 範圍，未修改。
- Deno 執行期（攔截 Deno.env.get，只記錄名稱）：四種情境都正常註冊 handler，沒有啟動錯誤。讀到的名稱都是 NODE_OPTIONS、SUPABASE_URL、SUPABASE_ANON_KEY；NODE_OPTIONS 是 Deno 載入 npm 套件時自行讀取，不是草稿程式碼讀取。

| 情境 | 啟動 | OPTIONS | route=statutes | route=intake 未登入 | 無 route 舊請求 |
|---|---|---|---|---|---|
| 沒有任何環境變數 | 正常 | 204 | 503 STRUCTURAL_OFFLINE | 401 | 502 |
| SUPABASE_URL、SUPABASE_ANON_KEY 為空字串 | 正常 | 204 | 503 STRUCTURAL_OFFLINE | 401 | 502 |
| 只有 SUPABASE_URL、SUPABASE_ANON_KEY（假值，指向 example.supabase.co） | 正常 | 204 | 500 | 401 | 502 |
| 只有付費金鑰與 SUPABASE_SERVICE_ROLE_KEY（假值），沒有 Supabase 設定 | 正常 | 204 | 503 STRUCTURAL_OFFLINE | 401 | 502 |

- 無 route 舊請求回 502，是因為測試時故意不給 Deno 網路權限，舊流程無法連到 law.moj.gov.tw；這是測試限制，不是啟動失敗。
- supabase_only 情境的 route=statutes 回 500，而不是 503：設定了假的 Supabase 位址但無法連線（無網路權限）時，錯誤沒有被歸類為 SCHEMA_NOT_READY。啟動本身正常，也沒有洩漏金鑰；此狀態碼是否應改為 503：REQUIRES TEST。
- 所有回應都不含任何假金鑰值或 anon key 假值（CONFIRMED）。

### 11.3 Bot 03 inspectReasoningProductionConfig（唯讀 git archive）

- Bot 03 分支 origin/feat/ai-lawyer-bot03-reasoning，commit 8b6b6b7f9c67f51b0ca5d5e67e4077933e6ce827（Wave 17）。以 git archive 取出到暫存目錄，沒有合併，測試後已刪除。
- 空環境：startup_mode STRUCTURAL_OFFLINE，external_calls 0，contains_raw_secrets false（CONFIRMED）。
- 只有 SUPABASE_URL、SUPABASE_ANON_KEY：STRUCTURAL_OFFLINE，ignored_paid_keys 為空（CONFIRMED）。
- GROQ_API_KEY + GEMINI_API_KEY：FREE_TIER_READY，available_free_providers 為 groq_free、gemini_free（CONFIRMED）。
- 同時放入 GROK_API_KEY、XAI_API_KEY、KLING_API_KEY、OPENAI_API_KEY、ANTHROPIC_API_KEY、SUPABASE_SERVICE_ROLE_KEY：paid_fallback_allowed false，zero_cost_enforced true，external_calls 0；被列入 ignored_paid_keys 的只有 XAI_API_KEY、OPENAI_API_KEY、ANTHROPIC_API_KEY。
- 誠實差異：GROK_API_KEY、KLING_API_KEY、SUPABASE_SERVICE_ROLE_KEY 沒有被 Bot 03 列入 ignored_paid_keys（名稱不符合其已知清單與付費樣式）。Bot 03 的做法是「忽略、永不呼叫」，不是拒絕啟動；這三個名稱未被標記，但也不會被它使用。Bot 02 的 legal-research 草稿本身完全不讀這三個變數（CONFIRMED）。是否請 Bot 03 補上這三個名稱：REQUIRES TEST（由 Bot 03 決定）。
- 回傳內容不含任何金鑰值（CONFIRMED）。


## 12. Wave 14：費用條文 SSOT 擴充與上游連線失敗 503 UPSTREAM_UNAVAILABLE

### 12.1 費用條文 SSOT 由 5 條擴充為 7 條（更新 8.1）

- 原 5 條的逐字內容與 content_sha256 不變（CONFIRMED）。新增的 2 條另外加上 source_url、article_no、verification_status 欄位，與時效快照一致。
- 新的 snapshot_sha256：52150891890e16eaded428763ba2371e622e51c1ba8c19b167ab01b97e5c（舊值 7b37cde2…44b1 已失效）。
- 與本機 ChLaw.json 逐字比對及重新擷取一致性：CONFIRMED。與總統府公報原文比對：NOT VERIFIED。

| 條文 | pcode | LawModifiedDate | content_sha256 |
|---|---|---|---|
| 民事訴訟法第 77-14 條 | B0010001 | 20231129 | 373fffbb881556b566648d08c45edba66f4c858f630c3109486dd5ff0217d9e1 |
| 強制執行法第 28-3 條 | B0010004 | 20190529 | 8b46ece84a07028ef483b25b009ee73babfd919c075d800ecb4f57aee6f95245 |

民事訴訟法第 77-14 條逐字（確實是非因財產權起訴的第一審裁判費）：

> 非因財產權而起訴者，徵收裁判費新臺幣三千元。
> 於非財產權上之訴，並為財產權上之請求者，其裁判費分別徵收之。

強制執行法第 28-3 條逐字：

> 債權人聲請執行，依第二十七條第二項逕行發給憑證者，徵收執行費新臺幣一千元。但依前條第一項規定計算應徵收之執行費低於新臺幣一千元者，依該規定計算徵收之。
> 債權人依前項憑證聲請執行，而依第二十七條第二項逕行發給憑證者，免徵執行費。
> 債權人依前二項憑證聲請強制執行債務人財產者，應補徵收按前條第一項規定計算執行費之差額。

誠實核對結果：第 28-3 條規範的是「依第 27 條第 2 項逕行發給憑證」時的執行費（一千元、再次發給憑證免徵、之後聲請執行債務人財產時補徵差額），不是非財產權強制執行費。非財產案件的執行費規定在第 28-2 條第 3 項：「執行非財產案件，徵收執行費新臺幣三千元。」（第 28-2 條已在原 5 條中）。周邊條文：第 28-1 條是執行程序不能進行時駁回聲請與預納執行費用；第 28-4 條在本機 ChLaw.json 中不存在。因此若 Bot 03／Bot 04 把第 28-3 條當作非財產權執行費依據，應改用第 28-2 條第 3 項：REQUIRES TEST（由使用該條的一方確認）。

### 12.2 上游連線失敗統一回 503 UPSTREAM_UNAVAILABLE

- supabase-store-adapter.mjs 新增 isUpstreamUnavailableError，辨識 TypeError「error sending request」、fetch failed、FetchError、ECONNREFUSED、ENOTFOUND／getaddrinfo、EAI_AGAIN、ETIMEDOUT、連線重設、Deno 網路權限不足（Requires net access）等，並檢查 cause。mapSupabaseError 將這類錯誤轉為 503 UPSTREAM_UNAVAILABLE，不附原始訊息或 db_code。
- route-handler.mjs 在公開路由、資料庫路徑、需登入路由的例外處理中，先判斷上游連線失敗再回 503；回應訊息固定為「上游資料服務暫時無法連線，請稍後再試」。
- index.ts 的 getUser 與轉接器的 getUserId：帶 token 但向 Supabase Auth 驗證時發生連線失敗，回傳 upstream_unavailable 標記，路由回 503；沒帶 token 仍先回 401。
- Node 模擬：5 種失敗（error sending request、ECONNREFUSED、FetchError、DNS ENOTFOUND、Requires net access），分別以拋出例外與回傳 error 物件兩種方式，4 條公開路由與 7 條需登入路由（帶 JWT）全部 503 UPSTREAM_UNAVAILABLE；7 條需登入路由未帶 token 全部 401（CONFIRMED）。
- Deno 實測：假的 SUPABASE_URL https://example.supabase.co 且不給網路權限。

| 路由 | 帶 token／公開 | 未帶 token |
|---|---|---|
| statutes、judgments、research、sentiment | 503 UPSTREAM_UNAVAILABLE | （公開路由不需登入） |
| intake、case-analysis、evidence、opponent-analysis、strategy、documents、voice-session | 503 UPSTREAM_UNAVAILABLE | 401 UNAUTHORIZED |

- Wave 13 記錄的 route=statutes 回 500 已變為 503 UPSTREAM_UNAVAILABLE（CONFIRMED）。
- 所有 503 回應都不含 SUPABASE_URL、主機名稱、anon key、token 或堆疊（CONFIRMED）。
- 無 route 的舊請求仍走 v29 流程，本次未修改。
- 正式部署環境中的實際上游故障行為：REQUIRES TEST（草稿從未部署）。
