# AIVAULT AI LAWYER — Bot 03 AI 法律推理工程（Phase 1）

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
  index.mjs                     對外入口（供 Bot 01 整合）
  README.md
  schemas/
    common.schema.json          共同資料結構（11 個 $defs）
    engines.schema.json         12 引擎各自的 input / output / result 規格
    api-contracts.schema.json   6 個預留 API 的請求／回應契約
  core/
    errors.mjs                  LegalReasoningError 與錯誤碼
    validator.mjs               迷你 JSON Schema 驗證器與輸入／輸出驗證
    free-model-adapter.mjs      供應商無關的免費模型轉接（預設離線結構模式）
    guardrails.mjs              不利事實、來源正規化、文書合規護欄
    engine-kit.mjs              引擎共用骨架
  engines/                      12 個引擎 + index.mjs 登錄表
  orchestrator/six-round-debate.mjs
  api/unified-endpoints.mjs
tests/ai-lawyer-reasoning/      node --test 單元測試
```

## 三、12 個推理引擎

| 編號 | 引擎 | 主要輸出 |
|---|---|---|
| 01 | 法律檢索 | queries、candidates、retrieval_status |
| 02 | 判例分析 | precedents（僅呼叫端提供者）、comparison、analysis_status |
| 03 | 案情調查 | timeline、disputed_facts、missing_information、parties |
| 04 | 證據分析 | evidence_items、gaps、claim_coverage |
| 05 | 法律適用 | issues、elements_check、application_status |
| 06 | 正方攻防 | arguments、weaknesses_acknowledged（不提供勝訴率） |
| 07 | 反方攻防 | attacks、anticipated_opponent_arguments |
| 08 | 心理及談判分析 | interests、hypotheses（標示假設）、negotiation_options |
| 09 | 辯論策略 | strategy_points、revisions、incorporated_rounds |
| 10 | 法律文書 | document（合規草稿） |
| 11 | 訴訟程序及風險 | procedural_checklist、risks（不推定法定期間） |
| 12 | 解決方案及策略決策 | options、recommendation |

每個引擎皆匯出 `engineId`、`name`、`description`、`inputSchema`、`outputSchema`、`run(input, context)`。
`run` 回傳：`engine_id`、`status`（CONFIRMED / NOT VERIFIED / REQUIRES TEST / BLOCKED）、`output`、`adverse_facts`、`legal_sources`、`reasoning_trace`、`uncertainties`、`data_integration_status`、`verification_mode`、`requires_human_review`；失敗時 `status: "BLOCKED"` 並附 `error`。

## 四、六輪閉環辯論

1. 己方主張（03、04、05、06）→ 2. 對方律師攻擊（07）→ 3. 法官角度審查（01、02、05、11）→ 4. 心理及談判分析（08）→ 5. 法律策略修正（09，納入第 2–4 輪）→ 6. 最終攻防報告（10、12）。

每輪都會把先前累積的不利事實、不確定性與前幾輪摘要放入 `debate_context` 傳給下一輪；每輪記錄 `carried_adverse_fact_ids`。不利事實只累積、不刪除，若有遺漏會丟出 `ADVERSE_FACT_SUPPRESSED`。第 6 輪最終報告包含不利事實摘要、不確定性清單、文書草稿、解決方案、`requires_human_review: true` 與非律師聲明。

## 五、預留統一 API（由 Bot 01 掛載）

`api/unified-endpoints.mjs` 匯出 `LEGAL_API_ROUTES`、`handleLegalRequest(path, body, context)`、`handlers`。
處理函式與框架無關，輸入為已解析 JSON `{ case, options? }`，輸出 `{ http_status, body }`；不做授權判斷，存取控制由 Bot 01 入口負責。

| 路徑 | 內容 |
|---|---|
| `/api/legal/intake` | 收案、驗證並正規化輸入，執行 03 |
| `/api/legal/case-analysis` | 03、04、05、06 |
| `/api/legal/evidence` | 04 |
| `/api/legal/opponent-analysis` | 預設執行六輪辯論，回傳第 2、3 輪 |
| `/api/legal/strategy` | 預設執行六輪辯論，回傳第 5 輪與最終報告（`options.skip_debate: true` 則只跑 09、12） |
| `/api/legal/documents` | 10，回傳合規文書草稿 |

錯誤對應 HTTP：INVALID_INPUT / ADVERSE_FACT_SUPPRESSED → 400；FREE_QUOTA_EXHAUSTED → 429；PAID_PROVIDER_FORBIDDEN → 403；CITATION_REQUIRED / MISSING_LEGAL_SOURCE → 422。

## 六、硬性護欄

- **不利事實**：每個引擎都會揭露對當事人不利的事實、對方證據、缺少的證據、無證據支撐的主張與資料缺口；輸入 `suppress_adverse_facts: true` 會被拒絕。
- **不使用付費 API**：模組不發出任何網路請求、不讀取環境變數或金鑰。免費額度耗盡一律回 `FREE_QUOTA_EXHAUSTED`，沒有付費備援路徑；指定付費供應商或要求付費備援會被拒絕（`PAID_PROVIDER_FORBIDDEN`）。
- **不捏造法源**：沒有來源時只產生 `pending_data_integration` 紀錄（`citation: null`）；呼叫端提供的來源若無 sha256 + source_url，一律標為 `NOT VERIFIED`。
- **法律文書**：必附 `source_citations`（已驗證或標記 `REQUIRES_VERIFIED_CITATION`）、`requires_human_review: true`、`not_licensed_attorney_disclaimer`。

## 七、驗證狀態

| 項目 | 狀態 |
|---|---|
| JSON Schema、驗證器、錯誤碼 | CONFIRMED（單元測試） |
| 免費模型轉接：離線模式、額度耗盡不轉付費、拒絕付費供應商 | CONFIRMED（以模擬轉接測試） |
| 免費模型轉接實際串接 ai-gateway | REQUIRES TEST（Phase 2，由 Bot 01 整合時注入） |
| 12 引擎輸入輸出契約、錯誤處理 | CONFIRMED（單元測試，使用合成測試資料） |
| 12 引擎的法律分析正確性 | NOT VERIFIED（待 Bot 02 真實法規／判決資料） |
| 護欄：不利事實、文書覆核與聲明、引用標記 | CONFIRMED（單元測試） |
| 六輪辯論順序、狀態傳遞、不利事實保存 | CONFIRMED（單元測試） |
| 六輪辯論的法律結論品質 | NOT VERIFIED（待 Bot 02） |
| 6 個 API 介面契約 | CONFIRMED（單元測試）；實際掛載 REQUIRES TEST（Bot 01） |
| Bot 02 真實法條／判決資料串接 | NOT VERIFIED |

測試中的案件資料皆為「結構測試用合成資料」，不是真實案件、法條或判決。
