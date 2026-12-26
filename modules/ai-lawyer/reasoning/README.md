# AIVAULT AI LAWYER — Bot 03 AI 法律推理工程（Phase 1 ＋ 藍圖對齊）

獨立分支：`feat/ai-lawyer-bot03-reasoning`（基底 `origin/main`）。本目錄只新增檔案，不修改任何既有功能。
零外部相依 ES Modules（`.mjs`），Node.js 可直接執行，Deno 亦可載入（已以 `deno eval` 驗證載入與執行六輪辯論）。

> 本模組輸出為 **AI 輔助之法律分析草稿**，並非持牌律師之法律意見，不得冒充持牌律師；所有輸出皆標記 `requires_human_review: true`。

## 一、第一基地（origin/main）既有資源盤點（唯讀）

| 類別 | 位置 | 說明 | Bot 03 處理方式 |
|---|---|---|---|
| 免費模型閘道 | `supabase/functions/ai-gateway/index.ts` | 共用 AI 閘道；自動供應商順序只用免費 gemini/groq，付費 grok 需明確要求且 `PAID_API_ALLOW` 含 `gateway_grok_explicit`；有配額事件紀錄（daily_quota / 429） | 不修改。`core/free-model-adapter.mjs` 以注入式 `invokeFree` 預留包裝介面 |
| 付費閘門 | `supabase/functions/_shared/paid_gate.ts` | 付費功能預設拒絕 | 不修改；Bot 03 本身不呼叫任何付費服務 |
| 協作池小模型 | `supabase/functions/dark-star-ebook-ingest/smallmodel.ts` | HF Space 池模式小模型，含法律關鍵字判斷 | 屬暗星協作池，只讀參考，不修改 |
| 法律題研究 | `supabase/functions/dark-star-photo-solve/legal-research.ts`、`legal-citation.ts` | 法域辨識（TW/CN）、官方網址判斷、條號解析 | 屬暗星拍照解題，不修改；日後可由 Bot 02 評估重用 |
| 天衡法律推理 | `modules/tianheng-blind-sim/src/legal-*.mjs`、`data/legal/` | 審計法規資料集（審計法、審計法施行細則、中央法規標準法，附 sha256 與來源網址）、法條解釋、涵攝、報告 | 屬天衡，不修改。其「可追溯來源（pcode#條號@sha256）」格式作為 `LegalSourceCitation` 的 `VERIFIED_LOCAL_DATASET` 判定依據（需 sha256 + source_url） |
| 其他法律頁面 | `royal-library-law.js`、`ai-tax-law.html` | 前端法律分類／稅法頁 | 不修改 |
| 模組慣例 | `modules/package.json`（`"type": "module"`）、`modules/tianheng-blind-sim/`（src/tests/README、`.mjs`） | — | 沿用 `.mjs` ES Module 慣例 |
| 測試慣例 | `tests/*.test.mjs` 以 `node --test`；`tests/**/*_test.ts` 以 `deno test` | — | 測試置於 `tests/ai-lawyer-reasoning/*.test.mjs` |

`origin/main` 上沒有 `legal-research/`、`dark-star-legal-ingest/` 或既有 `modules/ai-lawyer/`，因此本模組不會與既有 AI LAWYER 程式重複。

## 二、目錄結構

```
modules/ai-lawyer/reasoning/
  index.mjs                     對外入口（供 Bot 01 整合；含 Master Brain）
  README.md
  schemas/
    common.schema.json          共同資料結構（含 VerificationStatus、ExecutionStatus）
    engines.schema.json         12 引擎各自的 input / output / result 規格
    api-contracts.schema.json   6 個預留 API 的請求／回應契約
  core/
    errors.mjs                  LegalReasoningError 與錯誤碼
    validator.mjs               迷你 JSON Schema 驗證器與輸入／輸出驗證
    free-model-adapter.mjs      供應商無關的免費模型轉接（預設離線結構模式）
    guardrails.mjs              不利事實、來源正規化（含 PR #157 版本／授權欄位）、文書合規護欄
    blueprint-contract.mjs      三層知識、20 標準欄位、5 查證狀態、5 執行狀態常數與對應
    execution-status.mjs        第 13 章執行狀態與 STRUCTURAL_OFFLINE 不冒充檢查
    engine-kit.mjs              引擎共用骨架
  engines/                      12 個引擎 + index.mjs 登錄表
  orchestrator/six-round-debate.mjs
  orchestrator/master-brain.mjs 第 7 章 Master Brain 純契約編排骨架（Wave 2 串接三層調度器）
  templates/tw-legal-documents.mjs Wave 2 五種臺灣法律文書模板
  api/unified-endpoints.mjs
modules/ai-lawyer/data-layer/   PR #157（Bot 02）資料契約，已整合進本分支，未修改
tests/ai-lawyer-reasoning/      node --test 單元測試
```

## 二之一、PR #157 整合與藍圖對齊

- PR #157 `feat/ai-lawyer-data-contracts`（head `651f46f3`）以 merge commit 整合進本分支；其基底即本分支 Phase 1 commit `c4653f55`，無衝突。PR #157 在 GitHub 上的狀態未變更。
- 第 3 章三層知識架構：`fixed_knowledge_base` → `FIXED_LEGAL_KNOWLEDGE`、`live_web_search` → `LIVE_RESEARCH`、`case_memory` → `CASE_MEMORY`（`core/blueprint-contract.mjs`）。
- 第 4 章 20 個標準欄位（Wave 2 起改用 Bot 01 提供的權威清單，逐字一致、順序一致）：`1. record_id`、`2. source_id`、`3. jurisdiction`、`4. document_type`、`5. title`、`6. citation`、`7. source_url`、`8. published_at`、`9. retrieved_at`、`10. effective_from`、`11. effective_to`、`12. version_label`、`13. license_status`、`14. verification_status`、`15. content_sha256`、`16. ingestion_status`、`17. verified_at`、`18. verified_by`、`19. created_at`、`20. updated_at`。見「八、Wave 2」。
- 第 10 章 5 種查證狀態：`CONFIRMED`、`NOT VERIFIED`、`REQUIRES REVIEW`、`REJECTED`、`PENDING`。引擎結果新增 `verification_status`，來源新增 `blueprint_verification_status`。對應規則：`pending_data_integration`→PENDING、`REQUIRES_VERIFIED_CITATION`→REQUIRES REVIEW、`VERIFIED_LOCAL_DATASET`→REQUIRES REVIEW（須人工確認適用性，不自動升級為 CONFIRMED）、`REJECTED`→REJECTED、其他→NOT VERIFIED。原有 `status` 欄位保留 Phase 1 值以維持相容。

## 三、12 個推理引擎（藍圖第 5 章編號）

| 編號 | 引擎 | engine_id | 主要輸出／硬性規則 |
|---|---|---|---|
| 01 | 法律資料檢索及版本引擎 | `01-legal-retrieval` | queries、candidates、retrieval_status、version_tracking（用 PR #157 版本選擇；衝突時 REQUIRES REVIEW） |
| 02 | 判決及司法見解分析引擎 | `02-precedent-analysis` | precedents（僅呼叫端提供者）、comparison |
| 03 | 案件事實調查及訪談引擎 | `03-fact-investigation` | timeline、disputed_facts、missing_information、interview_questions |
| 04 | 證據分析引擎 | `04-evidence-analysis` | evidence_items（逐項 authenticity／probative 查證旗標）；**文件存在不等於內容真實或具證明力** |
| 05 | 法律涵攝及要件分析引擎 | `05-legal-application` | issues、elements_check、application_status |
| 06 | 當事人主張及正方論證引擎 | `06-proponent-advocacy` | arguments、weaknesses_acknowledged |
| 07 | 對方抗辯及反方攻擊引擎 | `07-opponent-advocacy` | attacks、anticipated_opponent_arguments |
| 08 | 法院觀點及爭點預測引擎 | `08-court-perspective` | predicted_issues、court_questions；**no_deterministic_ruling_prediction: true，ruling_prediction: null** |
| 09 | 程序、時效及法律風險引擎 | `09-procedure-limitation-risk` | deadline_calculations，**每項附 calculation_basis 與 pending_verification_conditions**；不自行推定期間天數 |
| 10 | 和解、協商及解決方案引擎 | `10-settlement-negotiation` | options、negotiation_considerations、recommendation |
| 11 | 法律文件生成及引用驗證引擎 | `11-legal-documents` | document、**citation_consistency_check**（法條、案號、網址、法規版本、內容雜湊、案件事實）；requires_human_review: true 與非律師聲明 |
| 12 | 整合策略及最終覆核引擎 | `12-integrated-strategy-review` | integrated_strategy、review_checklist、adverse_facts_summary |

Phase 1 的舊檔 `08-psychology-negotiation.mjs`、`09-debate-strategy.mjs`、`10-legal-documents.mjs`、`11-litigation-risk.mjs`、`12-resolution-strategy.mjs` 已刪除，沒有重複的舊引擎檔。

每個引擎皆匯出 `engineId`、`name`、`description`、`inputSchema`、`outputSchema`、`run(input, context)`，回傳 `engine_id`、`status`、`verification_status`、`execution_status`、`ai_reasoning_performed`、`output`、`adverse_facts`、`legal_sources`、`reasoning_trace`、`uncertainties`、`data_integration_status`、`verification_mode`、`requires_human_review`。

## 四、六輪閉環辯論（藍圖第 6 章）

1. 正方主張（03、04、05、06）→ 2. 反方攻擊（07）→ 3. 法院觀點（08）→ 4. 證據重新檢查（04、03）→ 5. 策略修正（09、10）→ 6. 最終整合（11、12）。

每輪都記錄並保留 `input`（案件快照、前幾輪摘要、承接的不利事實與不確定性）、`output`、`data_citations`、`revision_reason`，以及 `adverse_facts`、`execution_status`。不利事實跨輪只累積、不刪除。第 6 輪最終報告包含不利事實摘要、不確定性清單、文書草稿、引用一致性檢查、最終覆核清單、人工覆核標記與非律師聲明。

## 四之一、執行狀態（藍圖第 13 章）

`MODEL_AVAILABLE`、`MODEL_UNAVAILABLE`、`RULE_ONLY`、`STRUCTURAL_OFFLINE`、`REQUIRES_REVIEW`。
`STRUCTURAL_OFFLINE` 只代表離線結構流程（規則式、確定性），此時 `ai_reasoning_performed` 必為 `false`，並附說明文字；驗證器與 `assertNotImpersonatingAI` 會拒絕把它標成 AI 推理。免費額度耗盡時為 `MODEL_UNAVAILABLE`，並回 `FREE_QUOTA_EXHAUSTED`，不改用付費模型。

## 四之二、Master Brain（藍圖第 7 章）純契約編排骨架

`orchestrator/master-brain.mjs`，由 `index.mjs` 匯出 `runMasterBrain`、`buildProactiveFollowUps`、`buildKnowledgeDispatch`。

- `proactive_follow_up_questions`：因 `missing_facts`、`unverified_evidence`、`uncertain_limitation_date` 觸發。
- `knowledge_dispatch`：三層調度計畫，層代碼對齊 PR #157；案件記憶以 PR #157 `assertCaseMemoryScope` 檢查，跨案件資料整批拒絕。只產生計畫，`network_calls_performed: 0`、`paid_api_calls_performed: 0`。
- 依序執行 12 個引擎與六輪辯論，彙整不利事實與資料引用。
- 不產生虛構法條或判決；輸出附 `execution_status`、`verification_status`、`requires_human_review: true`。

## 五、預留統一 API（由 Bot 01 掛載）

`api/unified-endpoints.mjs` 匯出 `LEGAL_API_ROUTES`、`handleLegalRequest(path, body, context)`、`handlers`。

| 路徑 | 內容 |
|---|---|
| `/api/legal/intake` | 收案、驗證並正規化輸入，執行 03 |
| `/api/legal/case-analysis` | 03、04、05、06 |
| `/api/legal/evidence` | 04 |
| `/api/legal/opponent-analysis` | 預設執行六輪辯論，回傳第 2、3 輪 |
| `/api/legal/strategy` | 預設執行六輪辯論，回傳第 5 輪與最終報告（`options.skip_debate: true` 則只跑 09、10） |
| `/api/legal/documents` | 11，回傳合規文書草稿 |

錯誤對應 HTTP：INVALID_INPUT / ADVERSE_FACT_SUPPRESSED → 400；FREE_QUOTA_EXHAUSTED → 429；PAID_PROVIDER_FORBIDDEN → 403；CITATION_REQUIRED / MISSING_LEGAL_SOURCE → 422。

## 六、硬性護欄

- **不利事實**：每個引擎都會揭露對當事人不利的事實、對方證據、缺少的證據、無證據支撐的主張與資料缺口；輸入 `suppress_adverse_facts: true` 會被拒絕。
- **不使用付費 API**：模組不發出任何網路請求、不讀取環境變數或金鑰。免費額度耗盡一律回 `FREE_QUOTA_EXHAUSTED`。
- **不捏造法源**：沒有來源時只產生 `pending_data_integration` 紀錄（`citation: null`）。
- **法律文書**：必附 `source_citations`、`requires_human_review: true`、`not_licensed_attorney_disclaimer`，並執行引用一致性檢查。

## 七、驗證狀態

| 項目 | 狀態 |
|---|---|
| PR #157 整合（合併無衝突、PR #157 測試通過） | CONFIRMED |
| 三層知識契約對齊 PR #157 | CONFIRMED（單元測試） |
| 20 個標準欄位清單 | CONFIRMED（Wave 2 已改為 Bot 01 權威清單，測試以 deepEqual 逐字比對） |
| 5 種查證狀態、5 種執行狀態 | CONFIRMED（單元測試） |
| STRUCTURAL_OFFLINE 不冒充 AI 推理 | CONFIRMED（單元測試） |
| 12 引擎（新編號）輸入輸出契約、錯誤處理 | CONFIRMED（單元測試，使用合成測試資料） |
| 引擎 04、08、09、11 硬性規則 | CONFIRMED（單元測試） |
| 12 引擎的法律分析正確性 | NOT VERIFIED（待 Bot 02 真實法規／判決資料） |
| 六輪辯論新順序、每輪 input/output/data_citations/revision_reason、不利事實保存 | CONFIRMED（單元測試） |
| Master Brain 骨架 | CONFIRMED（單元測試）；實際連線三層資料 PENDING |
| 6 個 API 介面契約 | CONFIRMED（單元測試）；實際掛載 REQUIRES REVIEW（Bot 01） |

測試中的案件資料皆為「結構測試用合成資料」，不是真實案件、法條或判決。

## 八、Wave 2（步驟 7–11）

### 8.1 第 4 章 20 個標準欄位與半開區間

- `STANDARD_FIELDS_20` 改為 Bot 01 權威清單：`record_id`、`source_id`、`jurisdiction`、`document_type`、`title`、`citation`、`source_url`、`published_at`、`retrieved_at`、`effective_from`、`effective_to`、`version_label`、`license_status`、`verification_status`、`content_sha256`、`ingestion_status`、`verified_at`、`verified_by`、`created_at`、`updated_at`。
- `checkStandardFields(record)` 回傳缺漏欄位、必要欄位為空、額外欄位。
- 生效期間一律採半開區間 `[effective_from, effective_to)`：`targetDate >= effective_from`，且 `effective_to` 為 null／undefined 或 `targetDate < effective_to`。`targetDate === effective_from` 包含；`targetDate === effective_to` 排除。`isEffectiveOn`、`filterEffectiveVersions` 供引擎 01、三層調度器與引擎 11 版本檢查共用。日期格式不合法時視為不適用。

### 8.2 可注入三層知識調度器（`core/knowledge-dispatcher.mjs`）

- `fixedKnowledgeProvider`：查詢固定法律知識庫，以半開區間篩選適用版本，並逐筆檢查 20 個標準欄位。
- `liveResearchProvider`：呼叫 provider **之前**偵測機密資料、個人資料與案號：臺灣身分證字號、手機／市話、電子郵件、街道地址、銀行帳號、案件情境中的當事人真實姓名、法院案號（如 `113年度訴字第1234號`、`112年偵字第567號`）。
  - `sanitizePublicQuery(query, caseContext)` 回傳遮蔽後查詢與偵測類型（不回傳原始敏感值）。
  - 預設 `liveQueryPolicy: "block"`：偵測到敏感資料即 `REJECTED`，不呼叫 provider。`"mask"` 模式只送出遮蔽後查詢，送出前再檢查一次，仍有殘留即阻擋。
- `caseMemoryProvider`：以 PR #157 `assertCaseMemoryScope` 強制 `case_id` 隔離；跨案件紀錄回 `REJECTED` 且不輸出任何紀錄。
- 未注入 provider，或未明確設定 `allowExternalCall: true`（預設 false）時：0 次 provider 呼叫，標記 `PENDING` / `STRUCTURAL_OFFLINE`。調度器本身不發出網路請求。
- Master Brain 接受 `context.knowledgeDispatcher`，結果放在 `knowledge_dispatch_result`；調度取得的固定知識庫紀錄會併入引擎輸入的 `legal_sources`（資料層查證詞彙一律降為 `NOT VERIFIED`）。未注入時使用無 provider 的預設調度器。

### 8.3 免費模型轉接（`core/free-model-adapter.mjs`）

- 預設 `STRUCTURAL_OFFLINE`／`RULE_ONLY`，`ai_reasoning_performed: false`。
- 預留免費層介面 `groq_free`、`gemini_free`（`FREE_TIER_PROVIDERS`、`FreeTierProviderAdapter`）：只定義請求／回應契約，不含端點與金鑰。
- 必須同時「注入 transport」與「`allowExternalCall: true`」才會呼叫 transport；預設 `allowExternalCall: false` 回 `EXTERNAL_CALL_NOT_ALLOWED`。缺 transport、限流、`FREE_QUOTA_EXHAUSTED`、失敗或空回應時安全退回 `MODEL_UNAVAILABLE` ＋ `RULE_ONLY`（或 `STRUCTURAL_OFFLINE`）。永不嘗試付費備援。

### 8.4 引擎 11：五種臺灣法律文書模板與逐筆引用一致性檢查

- `templates/tw-legal-documents.mjs`：`civil_complaint` 民事起訴狀、`answer_brief` 答辯狀、`legal_attest_letter` 存證信函、`attorney_demand_letter` 律師函、`settlement_agreement` 和解書。`requested_document_type` 可用模板 id 或中文名稱指定；命中時 `document_type` 為模板名稱並附 `template_id`。
- 律師函明確標註「AI 輔助草稿，非持牌律師出具，須由執業律師覆核簽署後始得寄發」，並設 `requires_licensed_attorney_signature: true`。
- `citation_consistency_check` 對每筆引用檢查五個面向：(a) 法條 `citation`、(b) 案號 `case_number`（判決來源適用）、(c) `source_url`、(d) 版本 `version_label` ／ `[effective_from, effective_to)`、(e) `content_sha256` ＋ 事實一致性 `fact_alignment`。缺漏或未驗證降為 `NOT VERIFIED`／`REQUIRES REVIEW`；雜湊、版本或事實矛盾為 `REJECTED`；文書 `verification_status` 取最嚴重者，不會自動為 `CONFIRMED`。
- 一律保留 `requires_human_review: true` 與 `not_licensed_attorney_disclaimer`。
- 為了讓事實對應欄位能進入檢查，`normalizeLegalSources` 會保留 `case_number`、`expected_content_sha256`、`fact_ids`、`contradicted_fact_ids`、`fact_alignment`。

### 8.5 測試

- `tests/ai-lawyer-reasoning/wave2-dispatcher-documents.test.mjs`：20 欄位、半開區間邊界、三層調度器個資／案號阻擋與遮蔽、免費層安全退回、五種模板、逐筆五面向檢查。
- `tests/ai-lawyer-reasoning/cross-domain-e2e.test.mjs`：4 個 `MOCK_CASE`（`case_type: "MOCK_CASE"`、`is_mock_case: true`）：民事違約、刑事妨害名譽／詐欺、勞動資遣費、家事監護扶養。每個案件跑完整離線鏈：Master Brain → 三層調度（模擬 provider、個資與 case_id 檢查）→ 12 引擎 → 六輪辯論 → 引擎 11；套件合計涵蓋 5 種模板，並封鎖 `fetch` 確認 0 次網路呼叫。

## 九、Wave 3

### 9.1 資料層 → 推理引擎狀態轉接（`modules/ai-lawyer/data-layer/core/status-adapter.mjs`）

- PR #158 第 8 點列出的兩項剩餘不一致，在本分支以轉接處理（未合併 PR #158 或 Bot 04 分支）。
- `normalizeIngestionStatus(value)`：Bot 02 小寫 `pending / ingested / skipped_duplicate / halted_conflict / failed / quarantined` 與 Bot 01/04 大寫 `PENDING / INGESTED / SKIPPED_DUPLICATE / HALTED_VERSION_CONFLICT / REJECTED` 都統一為大寫標準值；`halted_conflict` → `HALTED_VERSION_CONFLICT`，`failed` → `FAILED`，`quarantined` → `QUARANTINED`。未知或空白值回 `PENDING` 並標記 `recognized: false`，不丟錯。
- `normalizeVerificationStatus(value)`：第十章 5 種狀態與 PR #157／舊引擎詞彙統一為第十章 5 種狀態。
- `toEngineCitation`（`legal-data-contract.mjs`）：PR #157 舊格式輸出不變；Bot 02 標準 20 欄紀錄（無 `layer`、第十章狀態、`content_sha256` 可為 null）改由 `toEngineCitationCompat` 寬鬆轉接。引擎引用的 `verification_status` 仍使用引擎允許的舊詞彙；第十章狀態保留在 `blueprint_verification_status`，原始值保留在 `source_verification_status`，匯入狀態保留在 `ingestion_status`（已正規化）。`CONFIRMED` 只有在授權允許且附雜湊與 HTTPS 網址時才對應 `VERIFIED_LOCAL_DATASET`，引擎仍不會自動升級為 `CONFIRMED`。
- Master Brain 在驗證前會自動轉接 `legal_sources` 中的資料層紀錄，因此 Bot 02 20 欄紀錄可直接作為 `legal_sources`。

### 9.2 零網路 Router Handler（`api/router-handler.mjs`）

- `handleLegalRouterRequest(request, context)` 回傳純物件 `{ status, body }`，不設定標頭、不做 CORS、不連網，供 Bot 01 掛入 `legal-research` 的 route 分流。
- route 來源：`request.route`、`query.route`、URL 的 `?route=`、`body.route`、`/api/legal/<route>` 路徑；多個來源不一致回 400 `INVALID_ROUTE`。支援 6 條推理路由及短路徑別名。
- 依 Bot 04 `legal-api-client.js`（multiplexer：POST `/functions/v1/legal-research?route=<route>`，body 同時帶 `route`）與 Bot 01 `unified-api.schema.json` 共同回應：`ok`、`route`、`jurisdiction`、`data`、`sources`、`verification_status`、`execution_status`、`requires_human_review`、`ai_disclosure`、`generated_at`。錯誤為 `body.error = { code, message, details, paid_fallback_attempted }`，前端可讀 `error.message`。
- Bot 04 intake 的 `message` 與 evidence 的 `documents` / `pages` 會轉成案件輸入；也接受 Bot 03 的 `{ case }` 格式。
- 錯誤碼：`INVALID_ROUTE`(404/400)、`INVALID_INPUT`(400)、`METHOD_NOT_ALLOWED`(405)、`ADVERSE_FACT_SUPPRESSED`(400)、`FREE_QUOTA_EXHAUSTED`(429，`execution_status: MODEL_UNAVAILABLE`)、`INTERNAL_ERROR`(500) 等。登入與案件存取控制由掛載端負責。
- 已部署 `legal-research` v29 的實際回應格式不在本分支內，對齊依據為 Bot 01 契約與 Bot 04 用戶端原始碼。

### 9.3 引擎 09：純規則式臺灣法定期間計算（`rules/tw-statutory-periods.mjs`）

- 8 種規則：`civil_general_15y`、`civil_tort_2y_10y`、`criminal_complaint_6m`、`civil_appeal_20d`、`criminal_appeal_20d`、`interlocutory_appeal_10d`、`admin_appeal_30d`、`admin_litigation_2m`。
- 曆法：始日不算入；以日定期間末日 = 起算日 + 日數；以月／年定期間末日 = 加計後之相當日，無相當日以該月末日。假日順延不套用，列為待確認。
- 每筆結果固定 `execution_status: "RULE_ONLY"`、`ai_reasoning_performed: false`、`is_final_legal_deadline: false`，附 `calculation_basis`（公式、起算日、曆法計算）、`statute_ref`（`verification_status: "REQUIRES REVIEW"`、`live_statutory_db_checked: false`）、`pending_verification_conditions`（起算點認定、時效中斷事由、時效不完成事由、末日遇例假日／國定假日順延、在途期間及送達合法性）與非定論聲明。侵權 2 年／10 年只列各候選日期，不挑選單一定論。
- 引擎 09 接受 `statutory_period_requests`，結果放在 `output.statutory_period_calculations`。

### 9.4 引擎 04：互相矛盾的證據

- 新增 `output.evidence_contradictions`：證據以 `contradicts_evidence_ids` 明示矛盾，或 `asserted_facts`（`[{ key, value }]`）在同一 key 記載不同值。相關證據標記 `contradiction_flag: true`，矛盾同時列入 `adverse_facts` 與 `uncertainties`，並在六輪辯論中逐輪保留。

### 9.5 測試

- `tests/ai-lawyer-reasoning/wave3-adapters-router-periods.test.mjs`：狀態轉接、Bot 02 紀錄進 Master Brain、6 條路由與 Bot 04 multiplexer 格式逐欄比對、錯誤碼、8 種期間規則。
- `tests/ai-lawyer-reasoning/adversarial-stress.test.mjs`：已失效法規、偽造案號與竄改雜湊、矛盾證據、跨案件記憶注入、惡意提示注入、個資／案號外洩到公開檢索，並封鎖 `fetch` 確認 0 次網路呼叫。

## 十、Wave 4

### 10.1 全球法域登錄表與跨境誤用防護（`jurisdictions/jurisdiction-registry.mjs`）

- `TW`：`phase_status: "PHASE1_ACTIVE"`、`statutory_period_rules_available: true`，連結 `tw-statutory-periods.mjs` 與臺灣 5 種文書模板。
- `US`、`JP`、`EU`、`SG`：`phase_status: "SKELETON_ONLY"`、`statutory_period_rules_available: false`，附 `legal_system`、`primary_languages`、`supported_templates: []`、`pending_data_sources`。骨架不含任何該法域的法律內容。
- `checkTwFormulaApplicability(jurisdiction)`：只有明確為 `TW` 才允許臺灣公式；其他法域、多法域（如 `TW,US`）或未知法域一律 `tw_formula_blocked: true`。未提供法域時沿用 Phase 1 預設 `TW`。
- 期間計算器（`calculateStatutoryPeriod` / `calculateStatutoryPeriods`，以及 `...ForJurisdiction` 別名）在 `opts.jurisdiction` 非 TW 時不計算任何日期，回 `BLOCKED_NON_TW_JURISDICTION`。
- 引擎 09 讀取 `input.jurisdiction`：非 TW 時 `statutory_period_calculations` 與 `deadline_calculations` 都不產生日期，`tw_formula_blocked: true`，並附 `cross_border_jurisdiction_warning`（跨境管轄權提示）與 `governing_law_notice`（準據法提示）。
- Master Brain 輸出 `jurisdiction_guard`；非 TW 時附上述兩項提示，並將 `verification_status` 設為 `REQUIRES REVIEW`。

### 10.2 引擎 04 舉證責任矩陣與引擎 10 協商情境

- 引擎 04 新增 `output.burden_of_proof_matrix`：每一列含 `issue_id`、`issue_summary`、`asserting_party`、`burden_bearer`、`existing_evidence_ids`、`evidentiary_gaps`、`corroboration_directions`、`verification_status`（`NOT VERIFIED` / `REQUIRES REVIEW`）。歸屬只是初步整理（`burden_allocation_final: false`）。`document_existence_does_not_prove_authenticity: true` 與 `evidence_contradictions` 保留。
- 引擎 10 新增 `output.negotiation_scenarios`：`target_option`、`concession_range_structure`（開價／目標／底線三個錨點）、`batna`（訴訟／仲裁／調解比較，引用不利事實與不確定性，`win_rate: null`）、`performance_security_clauses`（分期給付加速條款、強制執行公證、連帶保證／擔保物、違約金條款，皆需人工覆核）、`procedural_risk_notices`（訴訟期間、舉證風險、執行風險、時效風險）。
- 金額只在輸入 `negotiation_input.concession_anchors` 明確提供時引用；未提供時顯示待填。固定 `fabricated_win_rate_prohibited: true`、`fabricated_amount_prohibited: true`；缺少財務或證據基礎時為 `NOT VERIFIED`。
- `engines.schema.json` 已加入上述兩個輸出欄位。

### 10.3 不可變推理稽核快照（`audit/reasoning-audit-log.mjs`）

- `createReasoningAuditSnapshot(masterBrainResult, options)`：包含 `snapshot_version`、`case_id`、`jurisdiction`、`execution_status`、`verification_status`、`ai_reasoning_performed`、`three_layer_dispatch_summary`、12 引擎 `engines_summary`、六輪辯論每輪 input／output／data_citations／revision_reason、`adverse_facts_retention_check`、`citations_20_fields_and_hashes`、`pii_masked`。
- 以排序鍵的標準 JSON 計算 SHA-256（`node:crypto`，Node.js 與 Deno 皆可用），寫入 `snapshot_sha256`，並深度凍結。`generated_at` 只在 `options.generatedAt` 提供時寫入，以保持決定性。
- `options.maskPii: true` 時，在計算雜湊前遞迴遮蔽臺灣身分證、電話、email、地址、帳號、案號與 `options.caseContext` 中的當事人姓名。
- `verifyReasoningAuditSnapshot(snapshot)` 重新計算雜湊，回傳 `{ valid, expected_sha256, actual_sha256, reason }`。
- Master Brain 選用輔助：`runMasterBrainWithAudit(request, context, auditOptions)` 回傳 `{ result, audit_snapshot }`，不改變 `runMasterBrain` 的輸出。

### 10.4 測試

- `tests/ai-lawyer-reasoning/wave4-jurisdiction-audit.test.mjs`：法域登錄表、非 TW 跨境防護（計算器、引擎 09、Master Brain、辯論第 5 輪）、舉證責任矩陣、協商情境不捏造勝訴率或金額、稽核快照凍結、決定性、竄改偵測與 PII 遮蔽。

## 十一、Wave 5

### 11.1 多輪主動訪談狀態機（`interview/intake-interview-machine.mjs`）

- 六個階段固定順序：`initial_intake` → `fact_gap_probing` → `evidence_collection` → `timeline_verification` → `adverse_fact_check` → `ready_for_reasoning`。
- 5 大案件類別：`civil_contract` 民事契約、`tort_damages` 侵權損害、`criminal_complaint_defense` 刑事告訴／辯護、`labor_dispute` 勞動爭議、`family_custody_support` 家事監護／扶養。未指定類別時，第一輪先詢問類別。
- 每輪最多 3 題（`max_questions_per_turn: 3`）；同一階段仍有多個缺漏時回 2–3 題，只剩最後一個缺漏時才會只回 1 題。
- `createInterviewSession`、`advanceInterviewTurn`、`getInterviewSummary` 都是純函式；回傳的 session 經凍結，不會修改傳入的 session。回答依題目類型寫回 `case.facts`、`case.timeline`（含 `key_dates`）、`case.evidence`、`case.adverse_facts`。
- 強制不利事實探詢：`adverse_fact_check` 的問題全部處理完之前，不會進入 `ready_for_reasoning`；即使當事人一開始只提供有利事實也一樣。
- 串接：引擎 03 輸出 `interview_state`；Master Brain 輸出 `interview_session` 與 `interview_summary`；`/api/legal/intake` 的 `data` 新增 `interview_session`、`interview_summary`、`interview_stage`、`next_questions`。下一輪把 `interview_session` 與 `interview_answers` 放回 body（頂層或 `case` 內）即可延續。狀態不存在伺服器端，由呼叫端保存並帶回。既有單輪 intake 行為不變。

### 11.2 公開輿論／新聞風險純規則分析（`analysis/public-sentiment-risk.mjs`）

- 零網路；只接受事先整理的 `public_items` / `sentiment_summary`。
- 分析前先做第二層個資／案號檢查（重用 `knowledge-dispatcher.mjs` 的偵測，包含案件情境中的當事人姓名）。偵測到時回 `status: "REJECTED"`、`pii_blocked: true`；`includeSanitizedSummary` 可另外取得不含原始個資的遮蔽檢查摘要。
- 四個面向：`reputation_damage_risk`、`privacy_confidentiality_risk`、`settlement_leverage_impact`、`judicial_perception_impact`，以關鍵詞規則評估等級。`execution_status: "RULE_ONLY"`、`ai_reasoning_performed: false`。
- 硬性護欄：`public_opinion_is_not_court_fact: true`；每一項與整體評估只會是 `NOT VERIFIED` 或 `REQUIRES REVIEW`，輸入預設 `CONFIRMED` 或提示注入都不會升級。保留 `requires_human_review: true` 與非律師聲明。
- Router 新增 `/api/legal/sentiment`（別名 `sentiment`）。為維持既有 6 條推理路由清單，它列在 `SENTIMENT_ROUTE` / `ROUTER_ALL_ROUTES`，不放進 `ROUTER_ROUTES`。個資阻擋時 HTTP 422，錯誤碼 `CONFIDENTIAL_IN_PUBLIC_SEARCH`；缺少輸入時 400。`unified-endpoints.mjs` 一併匯出。

### 11.3 測試

- `tests/ai-lawyer-reasoning/wave5-interview-sentiment-benchmark.test.mjs`：5 類案件完整經過 6 階段、每輪題數、寫回、不得跳過不利事實檢查、intake 多輪整合；輿論四面向、個資阻擋、不升級為 CONFIRMED、sentiment 路由；封鎖 `fetch` 後連續 3 次執行 Master Brain + 12 引擎 + 六輪辯論 + 稽核快照，輸出與 `snapshot_sha256` 完全相同、輸入未被修改，並記錄耗時。

## 十二、Wave 6

### 12.1 語音 session 純邏輯控制器與即時插話（`voice/voice-session-controller.mjs`）

- 純函式、不可變（回傳凍結的新狀態）、零網路，不做語音辨識或 TTS，只整理文字。
- 狀態：`idle`、`listening`、`speaking`、`interrupted`、`closed`。
- 函式：`createVoiceSession`、`processVoiceTranscript`、`handleVoiceBargeIn`、`closeVoiceSession`、`getVoiceSessionSummary`，另有 `markVoiceReplyFinished`、`formatSpokenReply`、`segmentForSpeech`。
- 插話：系統朗讀中收到 `char_offset` 或 `segment_index` 時，將目前朗讀內容切成 `spoken_text`（已讀）與 `unspoken_text`（未讀），兩者相接等於原文；寫入凍結的 `interruption_history`；狀態經過 `interrupted` 回到可接收輸入，若插話附帶 `transcript` 則立即處理該語句。未在朗讀時插話回 `NOT_SPEAKING`；已結束的 session 回 `VOICE_SESSION_CLOSED`。
- 多輪訪談整合：每段轉寫文字套用到訪談狀態機目前第一個待答問題（或直接帶 `answers`），事實、時間軸、證據與強制不利事實檢查隨語音輪次同步。
- 朗讀回覆：`tts_text` 與 `tts_segments`（適合瀏覽器 Web Speech API 或本地免費 TTS），結尾強制附非持牌律師語音聲明；`execution_status: "RULE_ONLY"`、`ai_reasoning_performed: false`、`requires_human_review: true`、`external_calls: 0`。
- Router 新增 `/api/legal/voice-session`（別名 `voice-session`），列在 `VOICE_SESSION_ROUTE` / `ROUTER_ALL_ROUTES`，`ROUTER_ROUTES` 仍為原本 6 條。
  - `action`：`start`、`transcript`、`barge_in`、`close`，相容 Bot 04 前端的 `user_text`、`interrupt`、`end`；另有 `summary`、`reply_finished`。未指定 action 時，有 `voice_session` 或 `transcript` 視為 transcript，否則 start。
  - 狀態不存在伺服器端：呼叫端保存回應中的 `data.voice_session` 並在下一輪帶回。
  - `audio_chunk` 回 400（本模組不做語音辨識，需先提供 transcript）。

### 12.2 證據 OCR 三階段狀態機（`api/evidence-pipeline.mjs`）

- 階段對齊 Bot 04 `EVIDENCE_TIERS`：`DISPLAY_IMAGE` → `OCR_RESULT` → `CONFIRMED_EVIDENCE`。
- 純函式：`createEvidenceItem`、`transitionEvidenceStage`、`validateEvidencePipelineBatch`、`generateManualProofreadingChecklist`。
- 跳階（例如 `DISPLAY_IMAGE` → `CONFIRMED_EVIDENCE`）回 `REJECTED` / `INVALID_STAGE_TRANSITION`。
- 倒退只能一次退一階，且必須帶 `reset_ocr` / `rerun_ocr`（重新 OCR）；退回後 `user_confirmed` 重設為 false。
- `OCR_RESULT` → `CONFIRMED_EVIDENCE` 必須 `user_confirmed === true`，否則 `REJECTED` / `USER_CONFIRMATION_REQUIRED`。
- 即使成為 `CONFIRMED_EVIDENCE`，仍保留 `document_existence_does_not_prove_authenticity: true`，`confirmed_scope: "OCR_TRANSCRIPTION_ONLY"`：使用者確認的只是 OCR 轉錄內容，不代表法院可採性或實質真實性。
- 人工校對清單 `manual_proofreading_checklist`：`low_confidence_ocr`（預設門檻 `< 0.85`，可用 `confidence_threshold` 調整）、`missing_date`、`missing_signature`、`missing_amount`（涉及金錢或契約時）、`ocr_contradiction`（跨頁或跨項目的同一欄位記載不一致）。
- `/api/legal/evidence`：body 帶 `evidence_items`、`ocr_pipeline` 或 `transitions` 時執行管線。任何轉換被拒時回 HTTP 422，`error.pipeline_error_codes` 列出原因，`data` 附 `evidence_pipeline` 與 `manual_proofreading_checklist`。只有管線輸入時不執行引擎；同時帶既有 `documents` / `pages` / `evidence` / `case` 時照舊執行引擎並附加管線結果。未帶管線欄位的既有請求行為完全不變。

### 12.3 測試與 15 項驗收標準離線稽核

- `tests/ai-lawyer-reasoning/wave6-voice-evidence-acceptance.test.mjs`：語音生命週期、插話切分、訪談同步、朗讀聲明、voice-session 路由；證據三階段、跳階／倒退阻擋、未確認升級、校對清單、evidence 路由 422 與相容性；封鎖 `fetch` 的零網路檢查。
- 15 項驗收標準取自架構規格 `arch.md` 第 9 節 10 項與施工計畫 `plan.md` 第 10 節中不重複的 5 項（本次派工未附清單）。測試逐項執行離線檢查並輸出矩陣，狀態只用 `CONFIRMED` / `NOT VERIFIED` / `REQUIRES TEST` / `BLOCKED`；依賴 Bot 02 正式資料庫、Bot 01 Edge Function 部署或 Bot 04 實機測試的項目不標 CONFIRMED。

## 十三、Wave 7

### 13.1 三源歸屬標記（`core/provenance-tagger.mjs`，驗收標準第 11 項）

- `ORIGIN_TYPES` 固定三種：`CLIENT_STATEMENT`（客戶陳述）、`DOCUMENT_RECORD`（文件記載）、`AI_INFERENCE`（規則／模型推論）。
- 純函式：`tagProvenanceEntry`、`tagCaseFactsAndEvidence`、`tagEngineProvenance`、`assertProvenanceSeparation`、`summarizeProvenance`。
- 每筆事實、證據摘錄與分析／推論都帶 `origin_type` 與非空 `source_ref_id`。缺少 `origin_type`、混合多種來源、未知來源或缺少 `source_ref_id` 時回 `REJECTED`，並列出違規代碼（`mixed_origin_blocked: true`）。
- `CLIENT_STATEMENT` 與 `AI_INFERENCE` 若被標為 `CONFIRMED`，自動降級為 `REQUIRES REVIEW`，並在 `downgrades` 記錄 `AUTO_CONFIRM_BLOCKED`。
- 案件摘要、事實、主張、對造論點標為 `CLIENT_STATEMENT`（事實若標 `source: "document"` 則為 `DOCUMENT_RECORD`）；證據、文件、法源標為 `DOCUMENT_RECORD`；引擎輸出、不利事項（非直接來自當事人陳述者）、不確定性與推理步驟標為 `AI_INFERENCE`。
- 串接：`engine-kit.mjs` 讓 12 個引擎（含錯誤結果）都附 `provenance_entries` 與 `provenance_summary`；`six-round-debate.mjs` 每輪附 `provenance_entries` / `provenance_summary`（含該輪結論），辯論結果附 `provenance_summary`；`master-brain.mjs` 附頂層 `provenance_summary` 與 `provenance_separation_verified`；`reasoning-audit-log.mjs` 的快照記錄 `provenance_summary`、`provenance_separation_verified` 與各引擎的歸屬數量。
- Wave 6 的 15 項驗收矩陣中，第 11 項改以程式檢查 12 引擎、6 輪辯論與 Master Brain 後標為 `CONFIRMED`（離線推理層）。

### 13.2 去識別化推理品質評估器（`evaluation/quality-evaluator.mjs`）

- `evaluateReasoningQuality(masterBrainResult, auditSnapshot, options)`：純規則、零網路，`execution_status: "RULE_ONLY"`、`ai_reasoning_performed: false`。
- 8 項指標：`QM-01` 引用完整率、`QM-02` 不利事實保留率、`QM-03` 非持牌律師聲明、`QM-04` 三源歸屬覆蓋率（附 `separation_violations`）、`QM-05` PII 零洩漏、`QM-06` 偽造／未查證降級率、`QM-07` 執行狀態誠實度、`QM-08` 確定性雜湊一致性（`verifyReasoningAuditSnapshot`，可用 `options.referenceHashes` 比對）。
- `QM-05`：有已遮蔽快照時檢查快照（內含最終報告）；否則檢查快照與最終報告。偵測臺灣身分證、電話、email、地址、帳號、案號與 `caseContext` 當事人姓名，只回報數量與類型數。
- `QM-01` 只計算真實來源，略過 Bot 02 待串接的 placeholder；沒有真實引用時回 1（分母 0）。
- 報告只含彙總分數、數量、布林檢查與指標代碼，`de_identified: true`、`contains_case_secrets: false`。最後再檢查一次報告字串，若意外含有案件原文或個資，改為只保留代碼與分數。

### 13.3 11 條統一 `/api/legal/*` 路由與 Bot 02 資料層委派

- `UNIFIED_LEGAL_API_ROUTES_11`：8 條推理路由（`intake`、`case-analysis`、`evidence`、`opponent-analysis`、`strategy`、`documents`、`sentiment`、`voice-session`，即 `ROUTER_ALL_ROUTES`）加 3 條 Bot 02 資料層路由（`statutes`、`judgments`、`research`）。`ROUTER_ROUTES` 仍為原本 6 條。
- `DATA_LAYER_DELEGATED_ROUTES` 記錄 3 條資料層路由的負責者（Bot 02）、方法、用途與預期輸入／輸出契約。
- `handleLegalApiRoute(request, context)`：推理路由交給 `handleLegalRouterRequest`（行為不變）。資料層路由若注入 `options.dataLayerDelegates[route]`（或 `context.dataLayerDelegates[route]`），先檢查請求至少帶有該路由 `any_of` 欄位之一，再呼叫委派函式並包成 Bot 01 統一回應；缺少輸入回 400，委派函式丟錯回 500。未注入時回 HTTP 501、錯誤碼 `DELEGATED_TO_DATA_LAYER`，註明 `owner: "Bot 02"` 與契約，0 次網路呼叫。
- 既有 `handleLegalRouterRequest` 對 `statutes` 等資料層路由仍回 404，行為不變。

### 13.4 測試

- `tests/ai-lawyer-reasoning/wave7-provenance-evaluator-routes.test.mjs`：三源列舉、缺少／混合來源拒絕、禁止自動升級 CONFIRMED、12 引擎、6 輪辯論、Master Brain 與稽核快照的三源分離；評估器 8 項指標在乾淨與對抗／含個資輸入下的結果與去識別化；11 條路由、501 委派與注入 mock 委派。

## 十四、Wave 8

### 14.1 提示包與防幻覺驗證器（`prompts/engine-prompt-packs.mjs`）

- `buildEnginePromptPack(engineId, input, options)`：12 個引擎各自的繁體中文結構化提示包；`buildDebateRoundPromptPack(roundNumber, roundInput, options)`：六輪辯論提示包，輪次可寫 `1`–`6` 或 `round_1`–`round_6`。未知引擎或輪次回 `{ ok: false, error }`。
- 每個提示包的 system prompt 都注入 6 項強制護欄（`MANDATORY_GUARDRAILS`）：三源歸屬分離、禁止捏造法條／案號／裁判、禁止隱藏 `adverse_facts`、禁止確定性裁判預測與勝訴率、強制 JSON 輸出契約、`requires_human_review: true` 與非持牌律師聲明。只組裝文字，不呼叫模型（`model_called: false`）。
- `validateModelRawResponse(engineId, rawText, options)`：零外部呼叫。安全移除 Markdown JSON 程式碼框後解析；檢查必須是 JSON 物件、必要欄位（`output`、`adverse_facts`、`requires_human_review === true`、`not_licensed_attorney_disclaimer`）、`origin_type` 合法且不混合、`CLIENT_STATEMENT` / `AI_INFERENCE` 或未查證引用不得為 `CONFIRMED`、不得出現勝訴率（如「勝訴率 85%」、`win_rate: 0.85`）、不得有確定性裁判預測（如「法院必定判勝訴」、引擎 08 的 `ruling_prediction` 非 null）。
- 任何違規：`valid: false`、`execution_status: "REQUIRES_REVIEW"`、`fallback_execution_status: "RULE_ONLY"`，`verification_status` 為 `REQUIRES REVIEW`，涉及捏造或幻覺（勝訴率、裁判預測、未查證卻 CONFIRMED）時為 `REJECTED`，並回傳 `violations`。通過時仍為 `REQUIRES REVIEW`，通過不等於法律內容正確。

### 14.2 臺灣 8 類高頻案件爭點分類（`rules/tw-issue-taxonomy.mjs`）

- `TW_ISSUE_TAXONOMY`：`lease_deposit_repair` 租賃押金／修繕、`traffic_accident_tort` 車禍侵權、`consumer_dispute` 消費糾紛、`loan_promissory_note` 借貸／本票、`labor_severance_overtime` 勞資資遣／加班費、`defamation_intimidation` 妨害名譽／恐嚇、`fraud_mule_account` 詐欺／人頭帳戶、`divorce_custody_support` 離婚／監護／扶養費。
- 每類含 `case_type_id`、`label`、`domain`（civil / criminal / labor / family）、`issue_tree`、`required_evidence_checklist`（每項 `document_existence_does_not_prove_authenticity: true`）、`common_opponent_defenses`、`statute_lookup_topics`（只列檢索主題，`statute_text_pending_bot02: true`，不寫死條文正文或條號）。
- `listIssueTaxonomies()`、`getIssueTaxonomy(id, options)`、`matchIssueTaxonomy(queryOrCase, options)`（關鍵詞分類提示，不是法律判斷）。全部 `execution_status: "RULE_ONLY"`、`verification_status: "REQUIRES REVIEW"`。
- 非 TW 法域：`tw_taxonomy_applicable: false`，輸出跨境警語與 `REQUIRES REVIEW`，`matchIssueTaxonomy` 不回傳臺灣分類內容作為準據。

### 14.3 Bot 02 資料層委派轉接器（`adapters/bot02-delegate-adapter.mjs`）

唯讀盤點 `origin/feat/ai-lawyer-bot02-data` @ `8525886203ec60605d5669b39a707d3f900e49bb`（未合併）：

| 檔案 | 盤點到的簽章 |
|---|---|
| `modules/ai-lawyer/data/query/statute-search.mjs` | `searchStatutes(query, data = {}, options = {})` → `{ query, parsed, total, results, excluded_rule }`；`verifyStatuteCitation(query, records, options = {})`；`diffStatuteVersions(oldVersion, newVersion, options = {})` |
| `modules/ai-lawyer/data/parsers/judgment-parser.mjs` | `parseJudgmentText(text, options = {})`；`parseJudicialOpenData(doc, { retrieved_at } = {})`；`parseUploadedTxt(text, { file_name, retrieved_at, source_url } = {})`；`parseUploadedPdf(input, options = {})` |
| `modules/ai-lawyer/data/case-memory/case-memory-store.mjs` | `createInMemoryCaseMemoryStore()`、`createLocalPgCaseMemoryStore(env)`；`store.listFacts(user_id, case_id)`、`store.listEvidence(user_id, case_id)` 等，`user_id` / `case_id` 須為 UUID |

- 純依賴注入，本分支不 import Bot 02 檔案。
- `createBot02DataLayerDelegates({ statuteSearch, judgmentParser, caseMemoryStore }, options)` → `{ statutes, judgments, research }`，可直接放入 `handleLegalApiRoute(req, { dataLayerDelegates })`。紀錄經 `status-adapter.mjs` 正規化 ingestion_status 與第十章查證狀態，並做 20 欄檢查與半開區間 `[effective_from, effective_to)` 判斷；標為 CONFIRMED 但缺 20 欄或雜湊者降為 `REQUIRES REVIEW`。`judgments` 另標 `judicial_source_status: "BLOCKED"`；`research` 只查注入的本機資料，`live_research_performed: false`。
- `createBot02KnowledgeProviders({ statuteSearch, caseMemoryStore }, options)` → `{ fixedKnowledgeProvider, caseMemoryProvider }`，可直接放入 `createKnowledgeDispatcher(...)`。案件記憶以 `(user_id, case_id)` 讀取；沒有 `user_id` 時丟出 `CASE_MEMORY_USER_ID_REQUIRED`；回傳列標記 `layer: "CASE_MEMORY"`，由調度器再次檢查 `case_id` 範圍。
- 已另外把 Bot 02 上述檔案以唯讀方式取出到 repo 外的暫存目錄，實際注入執行：3 條委派路由皆回 200，案件記憶讀取 `scope_check: "CONFIRMED"`。repo 內測試使用簽章一致的 mock。

### 14.4 測試

- `tests/ai-lawyer-reasoning/wave8-prompts-taxonomy-bot02.test.mjs`：12 引擎與 6 輪提示包護欄、驗證器各種違規降級、8 類分類與非 TW 防護、Bot 02 轉接器接入 `handleLegalApiRoute` 與 `createKnowledgeDispatcher` + `runMasterBrain`，並在封鎖 `fetch` 下確認 0 次網路呼叫。

## 十五、Wave 9

### 15.1 Master Brain 串接爭點分類、提示包與時間軸檢查（`orchestrator/master-brain.mjs`）

- 自動以 `matchIssueTaxonomy` 比對案件內容，依 `jurisdiction` 判斷；結果輸出於 `issue_taxonomy_match`。非 TW 法域時不注入臺灣分類，並帶跨境警語。
- 比對成功且為 TW 時，將 `issue_tree`、`required_evidence_checklist`、`common_opponent_defenses` 放入引擎輸入的 `issue_taxonomy_context`：
  - 引擎 03 輸出 `issue_taxonomy`：爭點樹、必備證據清單缺口與追問。
  - 引擎 04 輸出 `issue_taxonomy_evidence_check`：逐項檢查必備證據是否出現在已提交證據中。
  - 引擎 07（六輪辯論第 2 輪）輸出 `common_opponent_defenses`。
- `options.include_prompt_bundle: true` 時，輸出 `prompt_bundle`：`engine_prompts`（12 個）、`debate_prompts`（6 輪）、`validator_ready: true`、驗證器護欄資訊、`external_calls: 0`。預設 `false`，不附提示包。
- 自動執行 `analyzeTimelineConsistency`，結果輸出於 `timeline_consistency`；偵測到的問題與緊急期間警示轉成 `adverse_facts`，並透過 `adverse_facts_hint` 進入各引擎與六輪辯論，因此第 4 輪「證據重新檢查」會收到並保留。`guardrails.mjs` 對這類提示保留原描述（`basis: "timeline_consistency"`），不加「當事人／使用者提示」前綴。
- `as_of_date` 取自 `options.as_of_date`、`case.as_of_date` 或 `knowledge_context.as_of_date`；未提供時不計算剩餘天數，也不使用系統時間，維持決定性。

### 15.2 契約高風險條款掃描（`analysis/contract-redflag-reviewer.mjs`）

- `reviewContractRedFlags(input, options)` 與 `TW_CONTRACT_REDFLAG_RULES`（10 類）：`excessive_liquidated_damages` 過高違約金、`unilateral_exemption` 片面免責、`unfair_non_compete` 不當競業、`unilateral_arbitrary_termination` 單方任意解約、`unfavorable_jurisdiction_clause` 不利合意管轄、`blank_promissory_note_auth` 空白本票授權、`missing_essential_terms` 缺日期／簽章／金額、`auto_renewal_trap` 自動續約陷阱、`excessive_nda_pii_clause` 過度保密／個資條款、`waiver_of_statutory_defenses` 放棄法定抗辯權。
- 輸入為 `{ stage: "CONFIRMED_EVIDENCE" }` 且 `verification_status: "CONFIRMED"` 或 `confirmed_by_user: true` 時 `evidence_confirmed: true`；否則 `evidence_confirmed: false`，附 `downgraded_reason`，提醒 OCR 或未確認文字不能當作已查證的契約證據。
- 每項發現與整體報告都帶 `execution_status: "RULE_ONLY"`、`origin_type: "AI_INFERENCE"`、`verification_status: "REQUIRES REVIEW"`、`requires_human_review: true`、`statute_text_pending_bot02: true`、`risk_level`、`matched_excerpt`（或缺漏說明）、`risk_explanation`、`revision_direction` 與非持牌律師聲明。不寫死條文或條號。

### 15.3 時間軸一致性與緊急期間偵測（`analysis/timeline-consistency.mjs`）

- `analyzeTimelineConsistency(input, options)`：蒐集 `facts`、`timeline`（客戶陳述）、有日期的 `evidence` 與 `document_records`（文件記載），分開存放於 `events_by_origin`。日期支援 `YYYY-MM-DD`、`YYYY/MM/DD`、`YYYY年M月D日` 與民國年格式。
- 偵測：`chronological_inversion`（明確 `sequence_after` 順序、`key_dates` 中結果類日期早於事件日、結果類事件早於原因事件）、`missing_or_invalid_date`、`same_day_factual_contradiction`（同日金額、狀態、發生與否或肯定／否定矛盾，並標示是否跨來源）。
- 期間：只有 `jurisdiction === "TW"` 時，使用 `statutory_periods` / `procedural_deadlines` 指定的規則（未指定時，車禍類用侵權期間、妨害名譽類用告訴期間）呼叫 `tw-statutory-periods.mjs`；提供 `as_of_date` 時，候選末日已過或剩餘 `<= 30` 日（`urgent_threshold_days` 可調）即列入 `urgent_period_warnings`，附計算依據與待確認條件。非 TW 時 `tw_period_check_blocked: true`，不執行臺灣期間公式，並附跨境通知。
- `timelineIssuesToAdverseFacts(analysis)` 將問題轉為 `adverse_facts`。

### 15.4 其他調整

- `evaluation/quality-evaluator.mjs` 的 PII 檢查略過雜湊欄位（如 `snapshot_sha256`）中的十六進位摘要，避免摘要中的數字被誤判為電話號碼。

### 15.5 測試

- `tests/ai-lawyer-reasoning/wave9-masterbrain-contract-timeline.test.mjs`：Master Brain 分類注入、非 TW 防護、提示包、10 類條款與確認狀態、時間軸三類問題、TW 期間警示與非 TW 攔截、第 4 輪取得時間軸不利事項、3 次執行快照雜湊一致。

## 十六、Wave 10

### 16.1 法庭／調解模擬詰問演練（`simulation/hearing-drill-controller.mjs`）

- `runHearingDrill(input, options)`：純函式、無狀態、零網路。可接受明確輸入 `{ adverse_facts, evidence_contradictions, burden_of_proof_matrix, timeline_consistency, case_type, jurisdiction }`，或直接接受 Master Brain 結果（自動從引擎 04 取矛盾證據與舉證矩陣，從頂層取不利事項與時間軸）。
- `HEARING_DRILL_ROLES`：`judge` 法官、`prosecutor` 檢察官、`mediator` 調解委員、`opposing_counsel` 對造律師。每個角色依素材產生具體問題；沒有素材時給基本說明問題。
- 回答風險提醒：`perjury_prohibition_notice`（不得作偽證、不得教唆偽證或捏造陳述）、`admission_risk_warning`（自認與過度陳述風險）、`evidence_investigation_motions`（可聲請調查證據的方向，並註明由當事人自行或諮詢執業律師後決定）。
- 每個角色與整體報告都帶 `no_deterministic_ruling_prediction: true`、`no_win_rate_prediction: true`、`requires_human_review: true`、非持牌律師聲明、`RULE_ONLY`、`AI_INFERENCE`、`REQUIRES REVIEW`。

### 16.2 臺灣法院與程序費用參考估算（`rules/tw-court-fee-estimator.mjs`）

- `estimateTwCourtFees` 與各程序函式：`civil_first_instance`、`civil_second_third_instance`、`payment_order`、`provisional_attachment`、`mediation`。
- 一審以累進級距逐級列出計算式與小計；二審／三審以一審參考費用 × 1.5 並列出計算式；支付命令與假扣押為固定聲請費參考；調解依金額級距。`options.fee_schedule` 可覆寫 `DEFAULT_TW_FEE_SCHEDULE`。
- 級距與費率是可設定的參考值，標記 `REFERENCE_PENDING_JUDICIAL_YUAN_PROMULGATION_AND_BOT02`，待司法院最新公告與 Bot 02 核驗；不寫死條文。
- 每項結果都帶 `RULE_ONLY`、`REQUIRES REVIEW`、`reference_only_notice: "僅供參考，以司法院最新公告標準與法院裁定為準"`、`statute_text_pending_bot02: true`、`no_win_rate_prediction: true`、`requires_human_review: true` 與非持牌律師聲明。
- 非 TW：`tw_fee_calculation_blocked: true`，不計算費用，附跨境通知。金額缺漏、負數或無法解析時回對應狀態，`estimated_fee_twd: null`，不代為假設金額。假扣押擔保金 `security_deposit_twd: null`，註明由法院裁定。
- 引擎 10 輸出新增 `procedural_cost_reference`：TW 且有 `claim_amount_twd` 或 `dispute_amount_twd` 時附完整估算；缺金額時 `claim_amount_missing: true`；非 TW 時附跨境通知。`guaranteed_settlement_amount: null`，不預測勝訴率。

### 16.3 整合前準備報告

- `docs/REASONING_READINESS_REPORT.md`：模組清單、`index.mjs` 匯出 API、Bot 02 與 Bot 04 整合接觸點、測試結果、15 項驗收矩陣與尚未完成項目。

### 16.4 測試

- `tests/ai-lawyer-reasoning/wave10-hearing-fees-readiness.test.mjs`。


## 十七、Wave 11

### 17.1 免費層 HTTP 傳輸（`providers/free-tier-http-transport.mjs`）

- 只允許 `groq_free` 與 `gemini_free`；其他或付費供應商回 `PAID_PROVIDER_BLOCKED`。
- `buildFreeTierHttpRequest`：只組出 `{ url, method, headers, body }`，不做網路 I/O。金鑰放在標頭（Groq 用 `Authorization`，Gemini 用 `x-goog-api-key`），不放在網址；另附已遮蔽金鑰的 `sanitized`。
- `parseFreeTierHttpResponse(provider, status, responseBody)`：取出模型文字；429 或錯誤回應中的額度／限流訊號回 `FREE_QUOTA_EXHAUSTED`。
- `createFreeTierHttpTransport(cfg)` / `executeFreeTierEngineCall(cfg, input)`：只有 `allowExternalCall === true`、提供 `fetchImpl` 且有 `apiKey` 時才呼叫一次；否則回 `STRUCTURAL_OFFLINE`、`external_calls: 0`。
- 額度耗盡時回 `MODEL_UNAVAILABLE`、`fallback_execution_status: "RULE_ONLY"`、`paid_fallback_attempted: false`，不會改用付費服務。
- 成功回應一律經 `validateModelRawResponse`：通過時仍為 `REQUIRES REVIEW`；不通過時 `REQUIRES_REVIEW` / `RULE_ONLY`，偽造類違規為 `REJECTED`，並附 `violations`。
- 所有回傳物件與錯誤字串都會遮蔽 apiKey、Bearer 與 `key=` 參數。

### 17.2 法律文件多格式匯出（`templates/document-export-formatter.mjs`）

- `formatDocumentMarkdown`、`formatDocumentPlainText`、`formatDocumentPrintStructure`、`exportLegalDocument(doc, { format })`。
- 可接受引擎 11 結果、`output` 或文件本身；適用民事起訴狀、答辯狀、存證信函、律師函、和解書。
- 三種格式都有開頭與結尾的非持牌律師聲明、引用查證附錄（`citation_id`、引用、`origin_type`、`verification_status`、未查證標示），以及從內文擷取的 `[待補填]` 清單（模板中的「（待填）」在匯出時統一顯示為 `[待補填]`）。

### 17.3 Bot 02 Wave 7 轉接（`adapters/bot02-delegate-adapter.mjs`）

- 唯讀盤點 `origin/feat/ai-lawyer-bot02-data` @ `3db50cc4`（未合併）。
- `deps.judgmentSearch.searchJudgments(records, filters)` 用於 `judgments` 與 `research`；`deps.caseMemoryStore.searchCaseMemory(user_id, case_id, query)` 用於 `research` 與第 3 層 provider。
- 維持 `(user_id, case_id)` 隔離、狀態正規化、20 欄檢查與半開區間；Wave 8 呼叫方式相容。

### 17.4 測試

- `tests/ai-lawyer-reasoning/wave11-transport-export-bot02v7.test.mjs`（7 項）。


## 十八、Wave 12

### 18.1 多法域法律聲明字典（`i18n/legal-disclaimers.mjs`）

- `LEGAL_DISCLAIMER_DICTIONARY` 涵蓋 `TW`（繁體中文）、`US`、`JP`（日文）、`EU`、`SG`（英文並附繁中標註）。
- 每筆包含 `jurisdiction`、`locale`、`not_licensed_attorney_disclaimer`、5 種第十章查證狀態的 `verification_status_labels`、`cross_border_tw_formula_blocked_warning`、`human_review_required_notice`。
- 非 TW 的警示說明臺灣期間、費用與爭點分類規則已停用；TW 的警示說明跨境因素仍須做準據法審查。
- 未知或多法域代碼使用安全的 fallback，一律不套用臺灣規則。
- 函式：`listSupportedDisclaimerJurisdictions()`、`getLegalDisclaimers(jurisdiction)`、`getVerificationStatusLabel(status, jurisdiction)`。

### 18.2 統一整合執行環境（`runtime/reasoning-runtime.mjs`）

- `createAiLawyerReasoningRuntime({ bot02Delegates, bot02Modules, freeTierTransport, options })` 回傳凍結的物件，預設完全離線，不含金鑰。
- 只提供 `bot02Modules` 時，自動以 `createBot02DataLayerDelegates` 建立委派，並以 `createBot02KnowledgeProviders` 建立第 1、3 層 provider 與知識調度器。
- 提供：`handleRoute`（11 條路由）、`runMasterBrain`、`runMasterBrainWithAudit`、`verifyAuditSnapshot`、`intake`、`evidence`、`reviewContractRedFlags`、`analyzeTimelineConsistency`、`generateHearingDrill`、`estimateTwCourtFees`、`exportDocument`、`evaluateQuality`、`buildEnginePromptPack`、`buildDebateRoundPromptPack`、`validateModelResponse`、`invokeFreeTierModel`、`getLegalDisclaimers`、`getVerificationStatusLabel`、`getRuntimeMetadata`。
- `invokeFreeTierModel` 預設回 `STRUCTURAL_OFFLINE`、`external_calls: 0`。

### 18.3 測試

- `tests/ai-lawyer-reasoning/wave12-runtime-i18n-smoke.test.mjs`（3 項）：封鎖 `fetch` 的 9 步生命週期、11 路由、多法域聲明。


## 十九、Wave 13

### 19.1 Edge Function `reasoningHandler` 橋接（`adapters/edge-function-reasoning-bridge.mjs`）

- 唯讀盤點 Bot 02 Wave 8 `286ec824` 的 `modules/ai-lawyer/data/edge-functions-draft/legal-research/route-handler.mjs`（未合併）。
- 匯出 `BOT02_WAVE8_AUDITED_COMMIT = "286ec824"`、`AUTHENTICATED_REASONING_ROUTES_7`、`createEdgeFunctionReasoningHandler({ supabaseStore, bot02Modules, freeTierTransport, options })`。
- 回傳的函式符合 Bot 02 `reasoningHandler(ctx)` 的呼叫方式與 patch 格式，內部使用 `createAiLawyerReasoningRuntime`。
- 處理 7 條需登入路由；`sentiment` 被直接呼叫時也會處理。
- 隔離：缺少登入者回 401；`user_id` 不符或案件不屬於本人回 403；轉送時一律使用已驗證的 `user_id`。
- 預設完全離線。

### 19.2 多法域聲明自動接線

- `runMasterBrain` 輸出新增 `jurisdiction_disclaimer_bundle`。
- `exportLegalDocument` 與 `formatDocumentPrintStructure` 依 `doc.jurisdiction || options.jurisdiction || "TW"` 附加。
- `runHearingDrill` 依法域附加；從 Master Brain 結果取法域時，也會讀 `jurisdiction_guard.jurisdiction_input`。
- 只新增欄位，TW 既有欄位與輸出不變。

### 19.3 測試

- `tests/ai-lawyer-reasoning/wave13-edge-bridge-i18n-wiring.test.mjs`（4 項）。


## 二十、Wave 14

### 20.1 費用估算校準（`rules/tw-court-fee-estimator.mjs`）

- 調解費依《民事訴訟法》第 77-20 條：未滿 10 萬元 0 元；10 萬元以上未滿 100 萬元 1,000 元；100 萬元以上未滿 500 萬元 2,000 元；500 萬元以上未滿 1,000 萬元 3,000 元；1,000 萬元以上 5,000 元。
- 新增 `estimateCompulsoryExecutionFee` 與程序 `compulsory_execution`（《強制執行法》第 28-2 條）：未滿 5,000 元免徵，以上按千分之八；可用 `execution_amount_twd`，也可用 `claim_amount_twd`。`non_monetary_execution: true` 時附非因財產權執行的參考定額。
- 每種程序附 `statutory_basis` 與 `judicial_yuan_surcharge_note`。`reference_only_notice` 改為「實際金額以司法院最新公告及法院裁定為準」；舊文字保留在 `LEGACY_REFERENCE_ONLY_NOTICE`。
- Wave 10 測試中的程序清單、提示文字與調解費 300,000 元的預期值（2,000 → 1,000）已同步更新。

### 20.2 8 類黃金案件測試

- `tests/ai-lawyer-reasoning/wave14-golden-8-cases.test.mjs`（4 項）：費用邊界與法條出處，以及 8 類案件經 `createAiLawyerReasoningRuntime` 的完整離線流程。


## 二十一、Wave 15

### 21.1 第 9 類爭點分類：`commercial_contract_breach`

- 商事契約／買賣承攬／合資違約，`domain: "civil"`。
- 爭點樹涵蓋契約成立與生效、遲延／不完全給付／瑕疵擔保、驗收與通知、解除或終止、違約金酌減檢核點、損害賠償與可得利益、合資出資與損益結算。
- 關鍵詞包含商事、供貨、採購、承攬、合資、違約金、交貨、貨款、驗收等。

### 21.2 對造書狀結構化反駁分析（`analysis/opponent-brief-analyzer.mjs`）

- `analyzeOpponentBrief(input, options)`：接受 `brief_type`（`complaint` / `answer` / `legal_notice` / `other`）、`brief_text`、`evidence_stage`、`confirmed_by_user`，以及我方的 `our_timeline`、`our_evidence`、`our_facts`、`verified_citations`、`jurisdiction`。
- 輸出 `opponent_claims`、`opponent_cited_authorities`、`conflicts_with_our_case`、`rebuttal_angles`、`supplemental_evidence_checklist`，並附 `RULE_ONLY`、`REQUIRES REVIEW`、不預測勝訴率或裁判、非持牌律師聲明與 `jurisdiction_disclaimer_bundle`。
- 引擎 06 與 `runtime.analyzeOpponentBrief` 已接線。

### 21.3 測試

- `tests/ai-lawyer-reasoning/wave15-commercial-opponent-brief.test.mjs`（4 項）。Wave 8 測試的分類數改為 9；Wave 14 黃金案件的商事契約案改為預期 `commercial_contract_breach`。

## 二十二、Wave 16

### 22.1 對造書狀接線引擎 07 與六輪第 2、4 輪

- `engines/07-opponent-advocacy.mjs`：輸入有 `opponent_brief` 或 `opponent_brief_text` 時，輸出附 `opponent_brief_analysis`、`opponent_brief_claims`、`unverified_opponent_citations`、`opponent_brief_conflicts`。
- `orchestrator/six-round-debate.mjs`：第 2 輪附 `opponent_brief_stress_test`；第 4 輪附 `opponent_brief_evidence_recheck`（未查證引用與衝突分別標記需查證、需重新檢查證據並反駁）。
- 沒有對造書狀時，引擎 07、各輪辯論與 Master Brain 輸出不變。

### 22.2 法條原文 SHA-256 快照核驗（`rules/statute-snapshot-verifier.mjs`）

- 對齊 Bot 02 Wave 10 `31506f6b` 的 `verified-fee-statutes-snapshot.json`（`articles[].article_content`、`article_key`、`LawURL`、`content_sha256`、`snapshot_sha256`），也接受一般的 `text`／`article_no`／`source_url` 格式。
- 6 種費用程序對應條文：一審 77-13、二三審 77-16、支付命令與假扣押 77-19、調解 77-20（《民事訴訟法》）；強制執行 28-2（《強制執行法》）。
- `estimateTwCourtFees` 與各單項估算函式可用 `options.verified_statute_snapshot` 傳入快照；`runtime.verifyStatuteSnapshot` 可直接核驗。
- 核驗不通過時維持 `statute_text_pending_bot02: true` 與 `REQUIRES REVIEW`。

### 22.3 測試

- `tests/ai-lawyer-reasoning/wave16-engine07-snapshot-verify.test.mjs`（5 項）。

## 二十三、Wave 17

### 23.1 法定期間條文 SHA-256 快照核驗

- `resolvePeriodRuleStatuteVerification(periodRuleId, snapshot)`：接受期間規則代號或 `"pcode:條號"`（10 條目標條文）。
- `calculateTwStatutoryPeriod(ruleId, dates, opts)` 與 `calculateTwStatutoryPeriods(requests, opts)`：`opts.verified_period_snapshot` 提供時附加核驗結果；未提供時與原函式輸出相同。
- 對齊 Bot 02 Wave 11 `b97856e8` 的 `verified-period-statutes-snapshot.json`。
- 抗告期間（民事訴訟法 487、刑事訴訟法 406）不在快照內，維持待核驗。

### 23.2 正式環境啟動安全檢查（`runtime/production-readiness-guard.mjs`）

- `inspectReasoningProductionConfig(env)` 與 `runtime.inspectProductionConfig(env)`。
- 沒有免費層金鑰時：`STRUCTURAL_OFFLINE` / `RULE_ONLY`。有 `GROQ_API_KEY` 或 `GEMINI_API_KEY` 時：`FREE_TIER_READY`，但仍預設 `RULE_ONLY`，需單次明確允許才會呼叫。
- 付費或未列入允許清單的金鑰一律忽略，且不回傳任何金鑰內容。

### 23.3 測試

- `tests/ai-lawyer-reasoning/wave17-period-verify-prod-guard.test.mjs`（5 項）。

## 二十四、Wave 18：瀏覽器可用的純規則離線組合

- 入口：`modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs`，整個相依樹沒有 `node:*` 匯入。
- 費用、期間、時間軸與快照核驗使用 `browser-safe/` 內的瀏覽器版副本；其他能力直接重用原本已不含 `node:*` 的模組。

### Bot 04 ES Module 匯入範例

```html
<script type="module">
  import { createBrowserOfflineRuleEngine } from "./modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs";
  const engine = createBrowserOfflineRuleEngine();
  const fees = engine.estimateCourtFee({ claim_amount_twd: 300000, jurisdiction: "TW" });
  const period = engine.calculateStatutoryPeriod("civil_appeal_20d", { service_date: "2026-01-05" });
  const sha = await engine && (await import("./modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs")).sha256HexSubtle("abc");
</script>
```

- 可用方法：`estimateCourtFee`、`calculateStatutoryPeriod`、`calculateStatutoryPeriods`、`classifyIssueTaxonomy`、`reviewContractRedFlags`、`checkTimelineConsistency`、`analyzeOpponentBrief`、`generateHearingDrill`、`renderLegalDocumentTemplate`、`exportLegalDocument`、`getLegalDisclaimers`、`verifyStatuteSnapshot`。
- 輸出維持 `RULE_ONLY`、`REQUIRES REVIEW` 與非持牌律師聲明，不提供勝訴率。

### 測試

- `tests/ai-lawyer-reasoning/wave18-browser-safe-bundle.test.mjs`（4 項）。

## 二十五、Wave 19

- 《強制執行法》第 28-2 條：未滿 5,000 元免徵；5,000 元以上每百元收七角，畸零不滿百元以百元計算。公式 `ceil(金額 / 100) × 0.7`。
- 《民事訴訟法》第 77-13 條：畸零不滿萬元以萬元計算，改以萬元為單位進位；上訴費沿用。
- 結果新增 `rounding_basis`。Node 版與瀏覽器版同步。
- 測試：`tests/ai-lawyer-reasoning/wave19-browser-golden-parity.test.mjs`（3 項）。

## 二十六、Wave 20

- 啟動檢查新增忽略 `GROK_API_KEY`、`KLING_API_KEY`、`SUPABASE_SERVICE_ROLE_KEY` 等付費或高權限金鑰，永不呼叫，也不回傳金鑰值。
- 期間快照對齊 Bot 02 Wave 13 `7b5d6076` 的 12 條版本，新增《民事訴訟法》第 487 條與《刑事訴訟法》第 406 條，抗告 10 日規則可核驗。Node 版與瀏覽器版同步。
- 測試：`tests/ai-lawyer-reasoning/wave20-guard-keys-12-period-verify.test.mjs`（3 項）。

## 二十七、Wave 21（階段 2 方案 A）

- `buildCaseFromBody` 相容前台的 `case.summary`（`case.case_summary` 優先）。
- 新增 `runtime/free-tier-route-enrichment.mjs`：選擇性啟用的免費層模型路徑，預設關閉。啟用時只允許 Groq／Gemini 免費金鑰，成功為 `REQUIRES_REVIEW`；429 或上游錯誤時 HTTP 200 並保留規則結果，附 `MODEL_UNAVAILABLE`、`fallback_execution_status: "RULE_ONLY"` 與 `error_code`。
- 新增 `adapters/legal-research-edge-entry.mjs`：`createLegalResearchEdgeEntry()` 零資料庫多路由入口草稿，含 CORS（GET、`x-client-info`）、OPTIONS 204、health、legacy v29 轉交、8 條推理路由與登入隔離；未部署。
- 測試：`tests/ai-lawyer-reasoning/wave21-stage2-zero-db-edge-entry.test.mjs`（7 項）。Node 327/327 通過；Deno 煙霧測試 22/22 通過。
