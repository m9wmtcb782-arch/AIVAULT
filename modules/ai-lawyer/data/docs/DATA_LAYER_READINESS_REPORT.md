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

### 8.1 `data/ai-lawyer/verified-fee-statutes-snapshot.json`（6,455 bytes）

- 來源：本機全國法規資料庫 `ChLaw.json`，UpdateDate `2026/12/11 上午 12:00:00`，授權 OGDL 1.0，來源檔 SHA-256 `42402269250e87bac5a65b981f469e4fd897ebdc7a28ea57c498521fab02894d`。條文為逐字原文，僅將 CRLF 正規化為 LF。
- 擷取與驗證工具：`modules/ai-lawyer/data/ingest/fee-statutes-snapshot.mjs`（`extractFeeStatutesSnapshot`、`verifyFeeStatutesSnapshot`、CLI）。
- `snapshot_sha256`：`7b37cde265f481d535914adb54a81c96ef70b6135748cd2b1b925c828f6444b1`
- 與本機 ChLaw.json 逐字比對（文字、pcode、LawModifiedDate）：CONFIRMED。與總統府公報原文比對：NOT VERIFIED（快照 `verification_status: "NOT VERIFIED"`）。

| 條文 | pcode | LawModifiedDate | content_sha256 |
|---|---|---|---|
| 民事訴訟法第 77-13 條 | B0010001 | 20231129 | `582a07f30e52f84035c35dab380863e759d03c9756cf01bbfb4738cdfd1acfc5` |
| 民事訴訟法第 77-16 條 | B0010001 | 20231129 | `fcbceafcf1414786f7b1c32f77a2d99fcdd54a7cc643a0ea2c6d34e4e023e258` |
| 民事訴訟法第 77-19 條 | B0010001 | 20231129 | `a1944440be216707b61a6943ea0a6a0b75cf26fa8518b0d0ba57d33b24aedcee` |
| 民事訴訟法第 77-20 條 | B0010001 | 20231129 | `9f6a0ca8c1697576dea7c992fc8a403be14ca60b6690e83d5779339e7ddb27c0` |
| 強制執行法第 28-2 條 | B0010004 | 20190529 | `7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1` |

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
