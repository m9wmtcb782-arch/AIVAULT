# Bot 03 推理層整合前準備報告（REASONING READINESS REPORT）

- 分支：`feat/ai-lawyer-bot03-reasoning`
- 產出：Wave 21（階段 2 方案 A）
- 範圍：只涵蓋 Bot 03 推理層與本分支內的資料層契約檔；不代表已部署、已串接正式資料庫或已在裝置上實測。

## 1. 模組清單

共 67 個檔案（含本報告）。

| 檔案 | 備註 |
|---|---|
| `modules/ai-lawyer/data-layer/README.md` | |
| `modules/ai-lawyer/data-layer/core/legal-data-contract.mjs` | |
| `modules/ai-lawyer/data-layer/core/status-adapter.mjs` | |
| `modules/ai-lawyer/data-layer/tests/legal-data-contract.test.mjs` | |
| `modules/ai-lawyer/reasoning/README.md` | |
| `modules/ai-lawyer/reasoning/adapters/bot02-delegate-adapter.mjs` | |
| `modules/ai-lawyer/reasoning/adapters/edge-function-reasoning-bridge.mjs` | |
| `modules/ai-lawyer/reasoning/analysis/contract-redflag-reviewer.mjs` | |
| `modules/ai-lawyer/reasoning/analysis/opponent-brief-analyzer.mjs` | |
| `modules/ai-lawyer/reasoning/analysis/public-sentiment-risk.mjs` | |
| `modules/ai-lawyer/reasoning/analysis/timeline-consistency.mjs` | |
| `modules/ai-lawyer/reasoning/api/evidence-pipeline.mjs` | |
| `modules/ai-lawyer/reasoning/api/router-handler.mjs` | |
| `modules/ai-lawyer/reasoning/api/unified-endpoints.mjs` | |
| `modules/ai-lawyer/reasoning/audit/reasoning-audit-log.mjs` | |
| `modules/ai-lawyer/reasoning/browser-safe/browser-court-fee-estimator.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/browser-safe/browser-statute-snapshot-verifier.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/browser-safe/browser-statutory-periods.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/browser-safe/browser-timeline-consistency.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/browser-safe/offline-rule-bundle.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/browser-safe/pure-sha256.mjs` | Wave 18 新增 |
| `modules/ai-lawyer/reasoning/core/blueprint-contract.mjs` | |
| `modules/ai-lawyer/reasoning/core/engine-kit.mjs` | |
| `modules/ai-lawyer/reasoning/core/errors.mjs` | |
| `modules/ai-lawyer/reasoning/core/execution-status.mjs` | |
| `modules/ai-lawyer/reasoning/core/free-model-adapter.mjs` | |
| `modules/ai-lawyer/reasoning/core/guardrails.mjs` | |
| `modules/ai-lawyer/reasoning/core/knowledge-dispatcher.mjs` | |
| `modules/ai-lawyer/reasoning/core/provenance-tagger.mjs` | |
| `modules/ai-lawyer/reasoning/core/validator.mjs` | |
| `modules/ai-lawyer/reasoning/docs/REASONING_READINESS_REPORT.md` | |
| `modules/ai-lawyer/reasoning/engines/01-legal-retrieval.mjs` | |
| `modules/ai-lawyer/reasoning/engines/02-precedent-analysis.mjs` | |
| `modules/ai-lawyer/reasoning/engines/03-fact-investigation.mjs` | |
| `modules/ai-lawyer/reasoning/engines/04-evidence-analysis.mjs` | |
| `modules/ai-lawyer/reasoning/engines/05-legal-application.mjs` | |
| `modules/ai-lawyer/reasoning/engines/06-proponent-advocacy.mjs` | |
| `modules/ai-lawyer/reasoning/engines/07-opponent-advocacy.mjs` | |
| `modules/ai-lawyer/reasoning/engines/08-court-perspective.mjs` | |
| `modules/ai-lawyer/reasoning/engines/09-procedure-limitation-risk.mjs` | |
| `modules/ai-lawyer/reasoning/engines/10-settlement-negotiation.mjs` | |
| `modules/ai-lawyer/reasoning/engines/11-legal-documents.mjs` | |
| `modules/ai-lawyer/reasoning/engines/12-integrated-strategy-review.mjs` | |
| `modules/ai-lawyer/reasoning/engines/_define.mjs` | |
| `modules/ai-lawyer/reasoning/engines/index.mjs` | |
| `modules/ai-lawyer/reasoning/evaluation/quality-evaluator.mjs` | |
| `modules/ai-lawyer/reasoning/i18n/legal-disclaimers.mjs` | |
| `modules/ai-lawyer/reasoning/index.mjs` | |
| `modules/ai-lawyer/reasoning/interview/intake-interview-machine.mjs` | |
| `modules/ai-lawyer/reasoning/jurisdictions/jurisdiction-registry.mjs` | |
| `modules/ai-lawyer/reasoning/orchestrator/master-brain.mjs` | |
| `modules/ai-lawyer/reasoning/orchestrator/six-round-debate.mjs` | |
| `modules/ai-lawyer/reasoning/prompts/engine-prompt-packs.mjs` | |
| `modules/ai-lawyer/reasoning/providers/free-tier-http-transport.mjs` | |
| `modules/ai-lawyer/reasoning/rules/statute-snapshot-verifier.mjs` | Wave 16 新增 |
| `modules/ai-lawyer/reasoning/rules/tw-court-fee-estimator.mjs` | |
| `modules/ai-lawyer/reasoning/rules/tw-issue-taxonomy.mjs` | |
| `modules/ai-lawyer/reasoning/rules/tw-statutory-periods.mjs` | |
| `modules/ai-lawyer/reasoning/runtime/production-readiness-guard.mjs` | Wave 17 新增 |
| `modules/ai-lawyer/reasoning/runtime/reasoning-runtime.mjs` | |
| `modules/ai-lawyer/reasoning/schemas/api-contracts.schema.json` | |
| `modules/ai-lawyer/reasoning/schemas/common.schema.json` | |
| `modules/ai-lawyer/reasoning/schemas/engines.schema.json` | |
| `modules/ai-lawyer/reasoning/simulation/hearing-drill-controller.mjs` | |
| `modules/ai-lawyer/reasoning/templates/document-export-formatter.mjs` | |
| `modules/ai-lawyer/reasoning/templates/tw-legal-documents.mjs` | |
| `modules/ai-lawyer/reasoning/voice/voice-session-controller.mjs` | |

## 2. 匯出 API

`modules/ai-lawyer/reasoning/index.mjs` 匯出 218 個名稱：

- `ATTORNEY_DEMAND_LETTER_NOTICE`（string）
- `AUTHENTICATED_REASONING_ROUTES_7`（object）
- `AUTHENTICITY_NOTICE`（string）
- `BOT02_AUDITED_COMMIT`（string）
- `BOT02_WAVE10_AUDITED_COMMIT`（string）
- `BOT02_WAVE11_AUDITED_COMMIT`（string）
- `BOT02_WAVE13_AUDITED_COMMIT`（string）
- `BOT02_WAVE7_AUDITED_COMMIT`（string）
- `BOT02_WAVE8_AUDITED_COMMIT`（string）
- `BROWSER_OFFLINE_BUNDLE_CAPABILITIES`（object）
- `BROWSER_OFFLINE_BUNDLE_META`（object）
- `CANONICAL_INGESTION_STATUSES`（object）
- `CASE_CATEGORY_LABELS`（object）
- `CROSS_BORDER_JURISDICTION_WARNING`（string）
- `DATA_LAYER_DELEGATED_ROUTES`（object）
- `DEFAULT_JURISDICTION`（string）
- `DEFAULT_OCR_CONFIDENCE_THRESHOLD`（number）
- `DEFAULT_TW_FEE_SCHEDULE`（object）
- `DISCLAIMER_JURISDICTIONS`（object）
- `DOCUMENT_EXPORT_FORMATS`（object）
- `ENGINES`（object）
- `ENGINE_IDS`（object）
- `ERROR_CODES`（object）
- `EVIDENCE_PIPELINE_STAGES`（object）
- `FALLBACK_LEGAL_DISCLAIMERS`（object）
- `FEE_PROCEDURE_STATUTE_ARTICLES`（object）
- `FEE_STATUTORY_BASIS`（object）
- `FREE_TIER_ENV_KEYS`（object）
- `FREE_TIER_HTTP_PROVIDERS`（object）
- `FREE_TIER_PROVIDERS`（object）
- `FreeModelAdapter`（function）
- `FreeTierProviderAdapter`（function）
- `GOVERNING_LAW_NOTICE`（string）
- `HEARING_DRILL_ROLES`（object）
- `INTERVIEW_CASE_CATEGORIES`（object）
- `INTERVIEW_STAGES`（object）
- `JURISDICTION_REGISTRY`（object）
- `KNOWN_PAID_OR_NON_FREE_ENV_KEYS`（object）
- `KnowledgeDispatcher`（function）
- `LEGACY_REFERENCE_ONLY_NOTICE`（string）
- `LEGAL_API_ROUTES`（object）
- `LEGAL_DISCLAIMER_DICTIONARY`（object）
- `LegalReasoningError`（function）
- `MANDATORY_GUARDRAILS`（object）
- `MASK`（object）
- `MAX_QUESTIONS_PER_TURN`（number）
- `MISSING_PLACEHOLDER_MARK`（string）
- `OPPONENT_BRIEF_TYPES`（object）
- `ORIGIN_TYPES`（object）
- `ORIGIN_TYPE_LABELS`（object）
- `ORIGIN_TYPE_LIST`（object）
- `PERIOD_STATUTE_ARTICLES`（object）
- `PERIOD_TARGET_STATUTE_ARTICLES`（object）
- `PERJURY_PROHIBITION_NOTICE`（string）
- `PROMPT_PACK_VERSION`（string）
- `QUALITY_METRIC_CODES`（object）
- `REASONING_ROUTES_8`（object）
- `REASONING_RUNTIME_VERSION`（string）
- `REFERENCE_ONLY_NOTICE`（string）
- `REGISTERED_JURISDICTIONS`（object）
- `REQUIRED_PENDING_CONDITIONS`（object）
- `ROUND_PLAN`（object）
- `ROUTER_ALL_ROUTES`（object）
- `ROUTER_ERROR_CODES`（object）
- `ROUTER_ROUTES`（object）
- `SENTIMENT_RISK_DIMENSIONS`（object）
- `SENTIMENT_ROUTE`（object）
- `SNAPSHOT_VERSION`（string）
- `SPOKEN_NON_ATTORNEY_DISCLAIMER`（string）
- `STATUS`（object）
- `STATUTORY_PERIOD_NOTICE`（string）
- `TIMELINE_ISSUE_KINDS`（object）
- `TW_CONTRACT_REDFLAG_RULES`（object）
- `TW_CONTRACT_REDFLAG_RULE_IDS`（object）
- `TW_DOCUMENT_TEMPLATES`（object）
- `TW_DOCUMENT_TEMPLATE_IDS`（object）
- `TW_FEE_PROCEDURES`（object）
- `TW_ISSUE_TAXONOMY`（object）
- `TW_ISSUE_TAXONOMY_IDS`（object）
- `TW_STATUTORY_PERIOD_RULES`（object）
- `TW_STATUTORY_PERIOD_RULE_IDS`（object）
- `UNIFIED_LEGAL_API_ROUTES_11`（object）
- `URGENT_PERIOD_THRESHOLD_DAYS`（number）
- `VERIFICATION_MODES`（object）
- `VOICE_SESSION_ROUTE`（object）
- `VOICE_SESSION_STATES`（object）
- `adaptDataLayerRecordsToLegalSources`（function）
- `addDaysIso`（function）
- `addMonthsIso`（function）
- `advanceInterviewTurn`（function）
- `analyzeOpponentBrief`（function）
- `analyzePublicSentimentRisk`（function）
- `analyzeTimelineConsistency`（function）
- `assertProvenanceSeparation`（function）
- `blueprint`（object）
- `buildBurdenOfProofMatrix`（function）
- `buildCaseFromBody`（function）
- `buildDebateRoundPromptPack`（function）
- `buildEnginePromptPack`（function）
- `buildFreeTierHttpRequest`（function）
- `buildKnowledgeDispatch`（function）
- `buildNegotiationScenarios`（function）
- `buildProactiveFollowUps`（function）
- `buildTemplateSections`（function）
- `calculateStatutoryPeriod`（function）
- `calculateStatutoryPeriodForJurisdiction`（function）
- `calculateStatutoryPeriods`（function）
- `calculateStatutoryPeriodsForJurisdiction`（function）
- `calculateTwStatutoryPeriod`（function）
- `calculateTwStatutoryPeriods`（function）
- `canonicalJson`（function）
- `checkCitationItem`（function）
- `checkTwFormulaApplicability`（function）
- `citationConsistencyCheck`（function）
- `closeVoiceSession`（function）
- `collectTimelineEvents`（function）
- `computeStatuteTextSha256`（function）
- `createAiLawyerReasoningRuntime`（function）
- `createBot02DataLayerDelegates`（function）
- `createBot02KnowledgeProviders`（function）
- `createEdgeFunctionReasoningHandler`（function）
- `createEvidenceItem`（function）
- `createFreeTierHttpTransport`（function）
- `createInterviewSession`（function）
- `createKnowledgeDispatcher`（function）
- `createOfflineAdapter`（function）
- `createReasoningAuditSnapshot`（function）
- `createVoiceSession`（function）
- `deepFreeze`（function）
- `deriveInterviewState`（function）
- `detectSensitive`（function）
- `e01`（object）
- `e02`（object）
- `e03`（object）
- `e04`（object）
- `e05`（object）
- `e06`（object）
- `e07`（object）
- `e08`（object）
- `e09`（object）
- `e10`（object）
- `e11`（object）
- `e12`（object）
- `estimateCivilAppealFee`（function）
- `estimateCivilFirstInstanceFee`（function）
- `estimateCompulsoryExecutionFee`（function）
- `estimateMediationFee`（function）
- `estimatePaymentOrderFee`（function）
- `estimateProvisionalAttachmentFee`（function）
- `estimateTwCourtFees`（function）
- `evaluateReasoningQuality`（function）
- `executeFreeTierEngineCall`（function）
- `execution`（object）
- `exportLegalDocument`（function）
- `extractDrillInputs`（function）
- `formatDocumentMarkdown`（function）
- `formatDocumentPlainText`（function）
- `formatDocumentPrintStructure`（function）
- `formatSpokenReply`（function）
- `generateManualProofreadingChecklist`（function）
- `getEngine`（function）
- `getInterviewSummary`（function）
- `getIssueTaxonomy`（function）
- `getJurisdiction`（function）
- `getLegalDisclaimers`（function）
- `getVerificationStatusLabel`（function）
- `getVoiceSessionSummary`（function）
- `guardrails`（object）
- `handleLegalApiRoute`（function）
- `handleLegalRequest`（function）
- `handleLegalRoute`（function）
- `handleLegalRouterRequest`（function）
- `handleVoiceBargeIn`（function）
- `handlers`（object）
- `hasEvidencePipelinePayload`（function）
- `inspectReasoningProductionConfig`（function）
- `listIssueTaxonomies`（function）
- `listJurisdictions`（function）
- `listSupportedDisclaimerJurisdictions`（function）
- `markVoiceReplyFinished`（function）
- `matchIssueTaxonomy`（function）
- `normalizeArticleNo`（function）
- `normalizeBot02Record`（function）
- `normalizeCaseCategory`（function）
- `normalizeIngestionStatus`（function）
- `normalizeVerificationStatus`（function）
- `parseFreeTierHttpResponse`（function）
- `processVoiceTranscript`（function）
- `registerJurisdictionSkeleton`（function）
- `resolveFeeProcedureStatuteVerification`（function）
- `resolvePeriodRuleStatuteVerification`（function）
- `resolveRouterRoute`（function）
- `resolveTemplateId`（function）
- `reviewContractRedFlags`（function）
- `runEngine`（function）
- `runHearingDrill`（function）
- `runMasterBrain`（function）
- `runMasterBrainWithAudit`（function）
- `runSixRoundDebate`（function）
- `sanitizeFreeTierLog`（function）
- `sanitizePublicQuery`（function）
- `segmentForSpeech`（function）
- `sha256Hex`（function）
- `stripJsonCodeFence`（function）
- `summarizeProvenance`（function）
- `tagCaseFactsAndEvidence`（function）
- `tagEngineProvenance`（function）
- `tagProvenanceEntry`（function）
- `timelineIssuesToAdverseFacts`（function）
- `toEngineCitationCompat`（function）
- `transitionEvidenceStage`（function）
- `validateEvidencePipelineBatch`（function）
- `validateModelRawResponse`（function）
- `validator`（object）
- `verifyReasoningAuditSnapshot`（function）
- `verifyStatuteSnapshot`（function）
- `verifyStatuteSnapshotBundle`（function）
- `verifyStatuteSnapshotRecord`（function）

## 3. 整合接觸點

### 3.1 Bot 02

- `adapters/bot02-delegate-adapter.mjs`：`createBot02DataLayerDelegates` 產生 `statutes` / `judgments` / `research` 委派；`createBot02KnowledgeProviders` 產生第 1 層與第 3 層 provider。以依賴注入使用 Bot 02 模組，本分支不 import Bot 02 分支檔案。Wave 8 唯讀盤點的 Bot 02 commit：`8525886203ec60605d5669b39a707d3f900e49bb`。Wave 11 唯讀盤點 Bot 02 Wave 7 `3db50cc4`：`judgmentSearch.searchJudgments(records, filters)` 接入 `judgments` 與 `research`；`caseMemoryStore.searchCaseMemory(user_id, case_id, query)` 接入 `research` 與第 3 層 `caseMemoryProvider`（有查詢字串時）。回傳結果再以 `(user_id, case_id)` 過濾；缺少兩者時不查案件記憶。未注入這兩個模組的 Wave 8 呼叫方式行為不變。以 `git archive` 取出的 Bot 02 `3db50cc4` 實際模組離線驗證通過。
- `data-layer/core/status-adapter.mjs`：正規化 ingestion_status 與第十章 5 種查證狀態。
- `handleLegalApiRoute`：11 條統一路由入口；資料層路由未注入委派時回 HTTP 501 `DELEGATED_TO_DATA_LAYER`。
- `createKnowledgeDispatcher`：三層知識調度，案件記憶檢查 `case_id` 範圍。
- 狀態：轉接器以 mock 與 Bot 02 實際模組離線驗證 — `CONFIRMED`（離線）；正式資料庫串接 — `PENDING`。

### 3.2 Bot 04

- `api/router-handler.mjs`：11 條 `/api/legal/*` 路由（8 條推理路由 + 3 條 Bot 02 委派路由），回應採 Bot 01 共同欄位。
- `voice/voice-session-controller.mjs`：語音 session 與插話；相容 Bot 04 的 `user_text` / `interrupt` / `end`。
- `api/evidence-pipeline.mjs`：證據三階段 `DISPLAY_IMAGE` → `OCR_RESULT` → `CONFIRMED_EVIDENCE`，對齊 Bot 04 `EVIDENCE_TIERS`。
- `interview/intake-interview-machine.mjs`：多輪訪談狀態機。
- 狀態：契約與離線路由測試 — `CONFIRMED`（離線）；Bot 04 前端實際串接與 iPhone／iPad 實機 — `REQUIRES TEST`。

## 4. 測試結果

- `node --test modules/ai-lawyer/data-layer/tests/*.test.mjs tests/ai-lawyer-reasoning/*.test.mjs`：327 項，通過 327，失敗 0（含 Wave 21 新增 7 項）
- Deno 煙霧測試（`deno eval --allow-read`）：14 項檢查，全部通過（6 個付費／高權限金鑰單獨、合併、與免費金鑰混合時都列為忽略且零外洩；Bot 02 `7b5d6076` 十二條期間快照實檔與整包 SHA-256；12 條目標條文與 8 個期間規則含抗告全部核驗；Node 與瀏覽器版一致；竄改第 487 條或第 406 條回 `SHA256_MISMATCH`；Master Brain 連續 3 次決定性；fetch 封鎖且 0 次呼叫）
- Master Brain 連續執行的稽核快照 SHA-256 一致（決定性）— `CONFIRMED`（離線）。

## 5. 15 項驗收標準矩陣

15 項取自 `arch.md` 第 9 節 10 項與 `plan.md` 第 10 節中不重複的 5 項，由 `tests/ai-lawyer-reasoning/wave6-voice-evidence-acceptance.test.mjs` 離線產生。

| # | 來源 | 驗收標準 | 狀態 | 依據 |
|---|---|---|---|---|
| 1 | arch.md §9-1 | 能對同一法條查出不同歷史版本，且舊版本正文 hash 不變 | NOT VERIFIED | 屬 Bot 02 資料層與正式資料庫 |
| 2 | arch.md §9-2 | 能依案件日期呈現可能適用版本 | NOT VERIFIED | 推理層半開區間規則離線通過；選版需 Bot 02 資料 |
| 3 | arch.md §9-3 | 法律結論附完整來源欄位 | NOT VERIFIED | retrieved_at 等欄位需 Bot 02 匯入紀錄 |
| 4 | arch.md §9-4 | 新聞／輿論與法源、證據分區 | CONFIRMED | sentiment 獨立路由，sources 不含輿情（離線）；前端分區需 Bot 04 實測 |
| 5 | arch.md §9-5 | 不同案件使用者互相隔離 | REQUIRES TEST | 依賴 Bot 02 RLS 與 Bot 01 授權 |
| 6 | arch.md §9-6 | 更正陳述後可追溯原始紀錄 | REQUIRES TEST | 屬 Bot 02 案件記憶 |
| 7 | arch.md §9-7 | 12 引擎共用 provenance manifest | NOT VERIFIED | 需 Bot 02 manifest；推理層三源標記已完成但未與正式 manifest 整合 |
| 8 | arch.md §9-8 | 無真實來源時不虛構 | CONFIRMED | 離線執行 ai_reasoning_performed=false，無來源被標為 CONFIRMED |
| 9 | arch.md §9-9 | 語音、影像、3D、即時搜尋、資料匯入分別驗收 | REQUIRES TEST | 需 Bot 04／Bot 01／Bot 02 實測 |
| 10 | arch.md §9-10 | 資料庫變更須有可回復方案 | NOT VERIFIED | 屬 Bot 02；本分支未做資料庫變更 |
| 11 | plan.md §10 | 客戶陳述、文件記載、AI 推論三者分開 | CONFIRMED | Wave 7 三源歸屬：12 引擎、6 輪、Master Brain 離線檢查通過 |
| 12 | plan.md §10 | 至少一項有依據的反方論點 | CONFIRMED | opponent-analysis 反方攻擊連結事實／證據（離線） |
| 13 | plan.md §10 | 文件不自行補造法條 | CONFIRMED | documents 引用一致性檢查；引文可點回來源需前端 |
| 14 | plan.md §10 | 即時語音可打斷等 | REQUIRES TEST | 推理層插話邏輯通過；實機需 Bot 04 |
| 15 | plan.md §10 | 零支出 | CONFIRMED | 離線網路與付費呼叫皆為 0 |

統計：CONFIRMED 6、NOT VERIFIED 5、REQUIRES TEST 4、BLOCKED 0。

## 6. 尚未完成

- Bot 01 Edge Function 掛載：`PENDING`。
- Bot 02 正式資料庫與 manifest 整合：`PENDING`。
- Bot 04 前端串接與實機測試：`REQUIRES TEST`。
- 費用級距、法定期間、爭點分類與條款的法律依據，均待司法院最新公告或 Bot 02 核驗：`REQUIRES REVIEW`。

## 7. Bot 01 一鍵掛載範例

```js
import { createAiLawyerReasoningRuntime } from "./modules/ai-lawyer/reasoning/index.mjs";

// bot02 模組由 Bot 01 在部署時注入；不注入時資料層路由回 HTTP 501 DELEGATED_TO_DATA_LAYER。
const runtime = createAiLawyerReasoningRuntime({
  bot02Modules: { statuteSearch, judgmentParser, judgmentSearch, caseMemoryStore },
});

// 在 legal-research Edge Function 內：
const { status, body } = await runtime.handleRoute({ method: "POST", path: "/api/legal/case-analysis", body: payload });
const { result, audit_snapshot } = await runtime.runMasterBrainWithAudit({ case: payload });
```

- 預設完全離線：`allowExternalCall: false`，`external_calls: 0`；免費層模型只有在注入 `freeTierTransport` 且其 `allowExternalCall === true` 時才會呼叫。
- 實際掛載到 Edge Function 與部署：`PENDING`。

## 8. Bot 02 `286ec824` `route-handler.mjs` 與 `createEdgeFunctionReasoningHandler` 整合說明

- 唯讀盤點：`origin/feat/ai-lawyer-bot02-data` @ `286ec8244c4931f324d0a956a2b61702c925ddd7`，路徑 `modules/ai-lawyer/data/edge-functions-draft/legal-research/route-handler.mjs`（未合併）。
- Bot 02 呼叫：`deps.reasoningHandler({ route, user: { id }, body, caseMemory })`；只有 `supabaseStore` 時另附 `supabaseStore` 與 `caseMemorySearch`。
- Bot 02 讀取回傳：`status`、`ok`、`data`、`sources`、`verification_status`、`execution_status`、`uncertainties`、`requires_human_review`、`error`，再包成共同回應格式。
- 需登入的 7 條路由：`intake`、`case-analysis`、`evidence`、`opponent-analysis`、`strategy`、`documents`、`voice-session`。`sentiment` 在 Bot 02 屬於公開資料路由，不會呼叫 `reasoningHandler`；橋接只在被直接呼叫時處理它。
- 橋接的隔離檢查：需登入路由缺少 `user.id` 時回 401；`body.user_id` 與登入者不符時回 403；有 `caseMemoryStore` 時確認 `case_id` 屬於本人，否則回 403。轉給路由的 `user_id` 一律改成已驗證的登入者。

```js
import { createEdgeFunctionReasoningHandler } from "./modules/ai-lawyer/reasoning/index.mjs";
const reasoningHandler = createEdgeFunctionReasoningHandler({ bot02Modules: { statuteSearch, judgmentParser, judgmentSearch, caseMemoryStore } });
// Bot 02：dispatchLegalRoute(req, { db, getUser, caseMemoryStore, reasoningHandler })
```

- 以 `git archive` 取出的 Bot 02 `286ec824` 實際 `route-handler.mjs` 離線實測：11 條路由皆 200；未登入 401；跨使用者案件與偽造 `user_id` 皆 403；只有 `supabaseStore` 的路徑 200；`fetch` 封鎖且 0 次呼叫。
- 實際部署：`PENDING`。

## 9. Wave 14 費用校準摘要

- 回應 Bot 04 Wave 4 稽核。
- 調解費依《民事訴訟法》第 77-20 條改為 5 級距：未滿 10 萬元免徵；10 萬元以上未滿 100 萬元 1,000 元；100 萬元以上未滿 500 萬元 2,000 元；500 萬元以上未滿 1,000 萬元 3,000 元；1,000 萬元以上 5,000 元。邊界 99,999／100,000／999,999／1,000,000／4,999,999／5,000,000／9,999,999／10,000,000 皆有測試。
- 新增民事強制執行費 `compulsory_execution`（《強制執行法》第 28-2 條）：未滿 5,000 元免徵；5,000 元以上按千分之八。4,999 → 0、5,000 → 40、1,000,000 → 8,000。非因財產權執行附參考定額註記。
- 6 種程序都附 `statutory_basis`、`judicial_yuan_surcharge_note`（第 77-27 條）、`RULE_ONLY`、`REQUIRES REVIEW`、`statute_text_pending_bot02: true`、`reference_only_notice: "實際金額以司法院最新公告及法院裁定為準"`。
- 法條出處與級距仍待 Bot 02 以正式法規資料核驗：`REQUIRES REVIEW`。
- `fee_schedule` 覆寫與非 TW 封鎖維持不變；舊格式調解級距覆寫仍可使用。
- 8 類黃金案件：7 類對應到既有爭點分類；商事契約（供貨違約金／貨款）不在既有 8 類爭點分類中，流程仍完整執行。

## 10. Wave 15：9 類爭點分類與對造書狀分析

- 新增第 9 類 `commercial_contract_breach`（商事契約／買賣承攬／合資違約），`domain: "civil"`，含爭點樹、必查書證、常見反方抗辯與檢索主題；不寫死條文。
- Wave 14 的 8 類黃金案件現在全部對應到爭點分類，商事契約案對應 `commercial_contract_breach`。
- 新增 `analysis/opponent-brief-analyzer.mjs` 的 `analyzeOpponentBrief`：輸出對造主張、對造引用、與我方的衝突、反駁角度、補證清單。對造引用只有在 `verified_citations` 中且為 `CONFIRMED` 時才標為 `CONFIRMED`，其餘一律 `NOT VERIFIED` 並標記需 Bot 02 或官方查證。未確認的書狀，其主張標為 `CLIENT_STATEMENT` 並附降級提示。
- 引擎 06（`06-proponent-advocacy.mjs`）在輸入有 `opponent_brief` 或 `opponent_brief_text` 時附 `opponent_brief_analysis`；沒有時輸出不變。指示中寫的檔名 `06-opponent-analysis.mjs` 不存在，實際引擎 06 是 `06-proponent-advocacy.mjs`。
- `createAiLawyerReasoningRuntime` 新增 `runtime.analyzeOpponentBrief`。
- 對造書狀分析的關鍵詞與正規表示式擷取屬規則式，結果須人工覆核：`REQUIRES REVIEW`。

## 11. Wave 16：對造書狀接線引擎 07／六輪第 2、4 輪，與法條 SHA-256 快照核驗

- 引擎 07（實際檔名 `engines/07-opponent-advocacy.mjs`；指示中的 `07-opponent-defense.mjs` 不存在）在輸入有 `opponent_brief` 或 `opponent_brief_text` 時，附上 `opponent_brief_analysis`、`opponent_brief_claims`、`unverified_opponent_citations`、`opponent_brief_conflicts`。沒有書狀時輸出與 Wave 15 相同。
- 六輪辯論（實際檔名 `orchestrator/six-round-debate.mjs`）：第 2 輪附 `opponent_brief_stress_test`；第 4 輪附 `opponent_brief_evidence_recheck`，把未查證引用標為 `EVIDENCE_VERIFICATION_REQUIRED`、衝突標為 `REBUTTAL_EVIDENCE_RECHECK_REQUIRED`。Master Brain 會把案件輸入原樣傳給引擎與辯論，因此不需修改 `master-brain.mjs`。沒有書狀時各輪輸出不變，Master Brain 連續 3 次輸出完全相同。
- 新增 `rules/statute-snapshot-verifier.mjs`：`computeStatuteTextSha256`、`verifyStatuteSnapshotRecord`、`verifyStatuteSnapshotBundle`、`resolveFeeProcedureStatuteVerification`、`verifyStatuteSnapshot`、`FEE_PROCEDURE_STATUTE_ARTICLES`、`BOT02_WAVE10_AUDITED_COMMIT = "31506f6b"`。使用 `node:crypto`，Node 與 Deno 皆可同步執行。
- Bot 02 `31506f6b` 的 `data/ai-lawyer/verified-fee-statutes-snapshot.json` 實際欄位：頂層 `snapshot_version`、`source`、`hash_rules`、`verification_status`（Bot 02 自標 `NOT VERIFIED`，因尚未與總統府公報逐字核對）、`verification_note`、`articles`、`snapshot_sha256`；每筆 `articles` 為 `pcode`、`LawName`、`LawModifiedDate`、`LawURL`、`article_no_raw`、`article_key`、`article_content`、`content_sha256`、`source_line_ending`。核驗器同時接受 `text`／`article_no`／`source_url` 與陣列、`{ statutes }`、`{ records }`、`{ items }`、`{ articles }`、單筆紀錄。
- 只有重算的條文 SHA-256 等於 `content_sha256`、`pcode` 與 `article_no` 符合該程序要求、且 `source_url` 存在時，該程序的 `statute_text_pending_bot02` 才轉為 `false`，並附 `verified_statute_source`。快照若有 `snapshot_sha256`，也會重算整包雜湊。竄改、缺快照、缺條文、缺 `source_url`、`pcode` 不符時，一律維持 `statute_text_pending_bot02: true`、`REQUIRES REVIEW`，並附 `verification_failure_reason`。
- `tw-court-fee-estimator.mjs` 的 6 個單項估算函式與 `estimateTwCourtFees` 接受 `options.verified_statute_snapshot`；未提供時輸出與 Wave 15 完全相同。`createAiLawyerReasoningRuntime` 新增 `verifyStatuteSnapshot`。
- 以 `git archive` 唯讀取出 Bot 02 `31506f6b` 實檔（未合併，測後已刪除 `/tmp/bot02w10`），Node 與 Deno 結果相同：5 條法條雜湊全部相符，整包 `snapshot_sha256` `7b37cde265f481d535914adb54a81c96ef70b6135748cd2b1b925c828f6444b1` 相符，6 種程序全部由 pending 轉為已核驗；竄改第 77-20 條 1 個字後，6 種程序全部維持 pending 與 `REQUIRES REVIEW`。
- 雜湊相符只代表條文文字與 Bot 02 快照一致，不代表已與總統府公報或司法院最新公告核對；費用仍為 `RULE_ONLY`、`REQUIRES REVIEW`，並保留「實際金額以司法院最新公告及法院裁定為準」。

## 12. Wave 17：法定期間條文 SHA-256 核驗與正式環境啟動安全檢查

- Bot 02 已推送 `data/ai-lawyer/verified-period-statutes-snapshot.json`（`origin/feat/ai-lawyer-bot02-data` @ `b97856e8`，Wave 11）。格式與 Wave 10 費用快照相同，另在每筆加上 `source_url`、`article_no`、`verification_status`（Bot 02 自標 `NOT VERIFIED`）。
- `rules/statute-snapshot-verifier.mjs` 新增 `PERIOD_STATUTE_ARTICLES`、`PERIOD_TARGET_STATUTE_ARTICLES`、`resolvePeriodRuleStatuteVerification`、`BOT02_WAVE11_AUDITED_COMMIT = "b97856e8"`。條文內容雜湊與整包 `snapshot_sha256` 都會重算；條文被竄改時優先回報 `SHA256_MISMATCH`。
- 期間規則對應條文：`civil_general_15y` → 民法 125；`civil_tort_2y_10y` → 民法 197；`criminal_complaint_6m` → 刑事訴訟法 237；`civil_appeal_20d` → 民事訴訟法 440；`criminal_appeal_20d` → 刑事訴訟法 349；`admin_appeal_30d` → 訴願法 14；`admin_litigation_2m` → 行政訴訟法 106。民法 126、127 與民事訴訟法 516 沒有對應的期間規則，可用 `"pcode:條號"` 查詢。
- `interlocutory_appeal_10d`（抗告 10 日）的依據是民事訴訟法第 487 條與刑事訴訟法第 406 條，不在 Bot 02 的 10 條內，因此即使提供完整快照也維持 `statute_text_pending_bot02: true`（`ARTICLE_NOT_IN_SNAPSHOT`）。
- `rules/tw-statutory-periods.mjs` 新增 `calculateTwStatutoryPeriod` 與 `calculateTwStatutoryPeriods`，支援 `opts.verified_period_snapshot`。未提供時輸出與原本的 `calculateStatutoryPeriod` / `calculateStatutoryPeriods` 完全相同。核驗通過後仍維持 `RULE_ONLY`、`REQUIRES REVIEW`、`is_final_legal_deadline: false`，並保留起算點、中斷、假日順延等待確認事項。非 TW 仍封鎖。
- 新增 `runtime/production-readiness-guard.mjs` 的 `inspectReasoningProductionConfig(env)`，並在 runtime 提供 `inspectProductionConfig`。只允許 `GROQ_API_KEY`（`groq_free`）與 `GEMINI_API_KEY`（`gemini_free`）；其他 AI／模型／語音金鑰列入 `ignored_paid_keys`，狀態 `IGNORED_PAID_KEY_NEVER_CALLED`。只檢查名稱與是否有非空白值，不回傳任何金鑰內容（`contains_raw_secrets: false`）。
- 以 `git archive` 唯讀取出 Bot 02 `b97856e8` 實檔（未合併，測後已刪除 `/tmp/bot02w11`）：Node 與 Deno 結果相同，10 條法條與整包 `snapshot_sha256` `9ca37b84804c17f7ec2b201c36d127b5ffd2b13820f6bc91c60ae1bc601e785d` 全部相符。
- 雜湊相符只代表文字與 Bot 02 快照一致；Bot 02 註明尚未與總統府公報逐字核對，因此仍為 `REQUIRES REVIEW`。

## 13. Wave 18：瀏覽器可用的純規則離線組合

- 相依樹稽核（9 項能力）：`rules/tw-court-fee-estimator.mjs`、`rules/tw-statutory-periods.mjs`、`analysis/timeline-consistency.mjs` 會經由 `rules/statute-snapshot-verifier.mjs` 匯入 `node:crypto`。其餘 6 項（爭點分類、契約紅旗、對造書狀、開庭演練、文書匯出、聲明詞典）及其相依檔都沒有 `node:*` 匯入。
- 既有 Node／Deno 檔案完全未修改。在 `browser-safe/` 新增：
  - `pure-sha256.mjs`：FIPS 180-4 純 JS `sha256Hex`，以及優先使用 `globalThis.crypto.subtle`、不可用時退回純 JS 的 `sha256HexSubtle`。
  - `browser-statute-snapshot-verifier.mjs`、`browser-court-fee-estimator.mjs`、`browser-statutory-periods.mjs`、`browser-timeline-consistency.mjs`：由對應 Node 檔逐行複製，只更換匯入來源（核驗器改用純 JS SHA-256）。
  - `offline-rule-bundle.mjs`：匯出 9 項能力、`sha256Hex`、`sha256HexSubtle`、`verifyStatuteSnapshotBrowser`、`BROWSER_OFFLINE_BUNDLE_META`、`createBrowserOfflineRuleEngine()`、`renderLegalDocumentTemplate()`。
- 從 `offline-rule-bundle.mjs` 出發的遞迴相依樹共 16 個檔案，`node:*` 匯入 0、bare specifier 0、`require(` 0、`process`／`Buffer` 0、`fetch` 呼叫 0。
- 瀏覽器版與 Node 版逐項比對：6 種費用程序（含 `verified_statute_snapshot`、竄改、非 TW）、8 種期間規則（含 `verified_period_snapshot`、竄改、非 TW）、時間軸檢查、快照核驗，結果完全相同。
- `renderLegalDocumentTemplate` 以 5 種臺灣模板建立草稿骨架，但不執行引擎 11 的五面向引用一致性檢查，引用一律標示 `REQUIRES_VERIFIED_CITATION`。
- 指示中的 `templates/legal-document-templates.mjs` 不存在，實際檔名是 `templates/tw-legal-documents.mjs`。
- `index.mjs` 只新增匯出 `BROWSER_OFFLINE_BUNDLE_META` 與 `BROWSER_OFFLINE_BUNDLE_CAPABILITIES`。
- 尚未在 iPhone Safari 或桌面瀏覽器實際載入：`REQUIRES TEST`（由 Bot 04 實測）。

## 14. Wave 19：第 28-2 條執行費與第 77-13 條裁判費進位校準、8 大黃金案型瀏覽器一致性

- 唯讀取出 Bot 02 `31506f6b` 的 `data/ai-lawyer/verified-fee-statutes-snapshot.json`（未合併，測後已刪除 `/tmp/bot02w10`）。《強制執行法》第 28-2 條 `content_sha256` `7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1` 重算相符。
- 第 28-2 條第 1 項逐字：「民事強制執行，其執行標的金額或價額未滿新臺幣五千元者，免徵執行費；新臺幣五千元以上者，每百元收七角，其畸零之數不滿百元者，以百元計算。」第 3 項：「執行非財產案件，徵收執行費新臺幣三千元。」
- 校準前：5,000 元以上按千分之八計算，沒有百元進位。校準後：`ceil(金額 / 100) × 0.7`。

| 執行標的金額 | 校準前 | 校準後 |
|---|---|---|
| 4,999 | 0 | 0 |
| 5,000 | 40 | 35 |
| 5,001 | 40 | 35.7 |
| 5,050 | 40 | 35.7 |
| 5,100 | 41 | 35.7 |
| 100,001 | 800 | 700.7 |
| 1,000,000 | 8,000 | 7,000 |

- 《民事訴訟法》第 77-13 條逐字末句：「其畸零之數不滿萬元者，以萬元計算。」校準前以百元為單位進位，校準後改以萬元為單位。例如 100,001 元：校準前 1,001 元，校準後 1,100 元；100,050 → 1,100；1,000,001 → 10,090。整萬元金額（如 300,000、1,500,000）結果不變。第 77-16 條上訴費沿用第 77-13 條。第 77-19 條與第 77-20 條為固定金額或級距，沒有進位規定。
- 執行費、一審與上訴裁判費結果新增結構化 `rounding_basis`，列出法條、逐字規則、進位單位、計算單位數與公式。
- `rules/tw-court-fee-estimator.mjs` 與 `browser-safe/browser-court-fee-estimator.mjs` 同步修改，兩者只差一行匯入來源。
- `wave14-golden-8-cases.test.mjs` 的執行費預期值更新：5,000 元由 40 改為 35，1,000,000 元由 8,000 改為 7,000。
- 新增 `tests/ai-lawyer-reasoning/wave19-browser-golden-parity.test.mjs`（3 項）：8 大黃金案型在爭點分類、契約紅旗、對造書狀、期間、6 種費用、開庭演練、5 種文書 × 3 格式、5 法域聲明上，瀏覽器組合與 Node 核心完全一致。
- 費率與進位仍待司法院最新公告確認：`REQUIRES REVIEW`。

## 15. Wave 20：啟動檢查金鑰隔離擴充與 Bot 02 Wave 13 十二條期間快照

- `runtime/production-readiness-guard.mjs`：`KNOWN_PAID_OR_NON_FREE_ENV_KEYS` 新增 `GROK_API_KEY`、`KLING_API_KEY`、`SUPABASE_SERVICE_ROLE_KEY`；樣式新增 `GROK`、`KLING`、`SERVICE_ROLE`。6 個指定金鑰（`GROK_API_KEY`、`KLING_API_KEY`、`SUPABASE_SERVICE_ROLE_KEY`、`XAI_API_KEY`、`OPENAI_API_KEY`、`ANTHROPIC_API_KEY`）都列為 `IGNORED_PAID_KEY_NEVER_CALLED`，`external_calls_allowed: false`。回傳物件不含任何金鑰值。
- 唯讀取出 Bot 02 `7b5d6076` 的 `data/ai-lawyer/verified-period-statutes-snapshot.json`（未合併，測後已刪除 `/tmp/bot02w13`）：共 12 條，整包 `snapshot_sha256` `e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2` 相符，12 條 `content_sha256` 全部相符。
- 新增條文：
  - 《民事訴訟法》第 487 條（`pcode` `B0010001`，`article_no`／`article_key` `487`）：「提起抗告，應於裁定送達後十日之不變期間內為之。但送達前之抗告，亦有效力。」`content_sha256` `a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050`。
  - 《刑事訴訟法》第 406 條（`pcode` `C0010001`，`article_no`／`article_key` `406`）：「抗告期間，除有特別規定外，為十日，自送達裁定後起算。但裁定經宣示者，宣示後送達前之抗告，亦有效力。」`content_sha256` `eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48`。
- Node 版 `rules/statute-snapshot-verifier.mjs` 與瀏覽器版 `browser-safe/browser-statute-snapshot-verifier.mjs` 同步：新增 `BOT02_WAVE13_AUDITED_COMMIT = "7b5d6076"`；`PERIOD_TARGET_STATUTE_ARTICLES` 擴充為 12 條，並新增 `"B0010001:487"`、`"C0010001:406"` 查詢代號。期間核驗在整包中任一條文內容被竄改時，一律回報 `SHA256_MISMATCH`。
- `rules/tw-statutory-periods.mjs` 與 `browser-safe/browser-statutory-periods.mjs` 同步轉出 `BOT02_WAVE13_AUDITED_COMMIT`；`index.mjs` 與瀏覽器組合也匯出它。計算邏輯未改。
- 使用 12 條實檔時，8 個期間規則（含抗告 10 日）全部 `statute_text_pending_bot02: false`，並附 `verified_statute_source`；仍維持 `RULE_ONLY`、`REQUIRES REVIEW`、`is_final_legal_deadline: false`。Bot 02 快照自標 `NOT VERIFIED`（尚未與總統府公報逐字核對）。
- 既有測試更新：`wave17-period-verify-prod-guard.test.mjs` 的目標條文數由 10 改為 12；合成快照因此含 487、406，抗告期間改為可核驗，已核驗規則數由 7 改為 8。

## 16. Wave 21：階段 2 方案 A — 零資料庫免費層真實 AI 推理準備

- `api/router-handler.mjs`：`buildCaseFromBody` 同時接受 `case.case_summary` 與 Bot 04 前台的 `case.summary`；只有 `case.case_summary` 省略或空白時才採用 `case.summary`，既有行為不變。strategy、opponent-analysis、documents 以前台格式送出時回 HTTP 200。
- 新增 `runtime/free-tier-route-enrichment.mjs`（由 `api/router-handler.mjs` 與 `index.mjs` 匯出）：選擇性啟用的免費層模型路徑。預設關閉，維持 STRUCTURAL_OFFLINE／RULE_ONLY、0 次外部呼叫。啟用（`allowExternalCall: true` 或 `enableFreeTierModel: true`）時先經 `inspectReasoningProductionConfig(env)`，只允許 `GROQ_API_KEY`／`GEMINI_API_KEY`；付費或特權金鑰一律 `IGNORED_PAID_KEY_NEVER_CALLED`。只透過注入的 `fetchImpl` 呼叫，不直接發出網路請求。
  - 成功且通過 `validateModelRawResponse`：`execution_status: "REQUIRES_REVIEW"`、`verification_status: "REQUIRES REVIEW"`，附 `free_tier.model_output`。
  - 429／額度耗盡／上游錯誤／逾時：HTTP 200，保留原本確定性規則結果，附 `execution_status: "MODEL_UNAVAILABLE"`、`fallback_execution_status: "RULE_ONLY"`、`error_code`（如 `FREE_QUOTA_EXHAUSTED`）。
  - 模型輸出未通過驗證：HTTP 200，`execution_status: "REQUIRES_REVIEW"`、`fallback_execution_status: "RULE_ONLY"`、`error_code: "MODEL_OUTPUT_VALIDATION_FAILED"`。
  - 沒有免費金鑰或未注入 `fetchImpl`：0 次呼叫，維持規則結果。
  - 既有引擎丟出 `FREE_QUOTA_EXHAUSTED` 時的 HTTP 429 行為未改。
- `adapters/edge-function-reasoning-bridge.mjs`：接受 `env`、`fetchImpl` 與 options 內的啟用旗標；只有啟用時才附加 `free_tier` 等欄位，預設回傳與 Wave 20 相同。
- 新增 `adapters/legal-research-edge-entry.mjs`：`createLegalResearchEdgeEntry(options)`，零資料庫多路由 Edge 入口草稿（未部署，未修改 Bot 02 的 `modules/ai-lawyer/data/`）。
  - CORS：預設允許清單含 `https://m9wmtcb782-arch.github.io` 並回應該 Origin；`allowAllOrigins: true` 時回 `*`。`Access-Control-Allow-Methods: GET, POST, OPTIONS`；`Access-Control-Allow-Headers: content-type, apikey, authorization, x-client-info`。OPTIONS 回 204。
  - GET／POST `route=health` 回 200，附 `zero_db_mode`、`production_config`、`supported_routes`，不含任何金鑰原值。
  - 沒有 route 且提供 `legacyV29Handler` 時轉交 v29 流程並保留 CORS 標頭。
  - 預設接上 Bot 03 reasoningHandler；8 條推理路由在零資料庫模式下不依賴資料表。7 條案件路由未登入回 401，`user_id` 不一致或案件不屬於登入者（`caseOwners`／`authorizeCase`）回 403。
  - statutes、judgments、research 在零資料庫模式誠實回 503 `SCHEMA_NOT_READY`；提供就緒的 `dbStore` 時委派。
  - 可選 `verifiedFeeSnapshot`／`verifiedPeriodSnapshot`，回應附 SHA-256 核驗摘要。
- 測試：`tests/ai-lawyer-reasoning/wave21-stage2-zero-db-edge-entry.test.mjs`（7 項）。Node 全部 327/327 通過。Deno 煙霧測試 22 項檢查全部通過，真實網路呼叫 0 次。
- 限制：此入口尚未部署；`resolveUser` 需由部署端注入真正的 JWT 驗證；免費層模型只在明確啟用時才會呼叫。狀態：`REQUIRES REVIEW`。
