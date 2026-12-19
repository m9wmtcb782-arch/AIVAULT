# AIVAULT AI LAWYER — 權威共同契約（步驟 1–3）

維護者：Bot 01（總指揮及整合）
分支：`feat/ai-lawyer-step1-3-contracts`（自 `origin/main` `5b998b9b` 切出）
契約版本：1.0.0
依據：開創者 2026-12-19 提供之《AIVAULT AI 律師系統 完整建置規劃暨技術施工藍圖》第三、四、五、六、十、十三章與第二十章步驟 1–3。

> 本目錄只定義資料契約與純驗證邏輯。**未套用任何資料庫 migration、未部署 Edge Function、未匯入真實法律資料、未呼叫任何模型或付費 API。**
> 通過測試只代表契約行為正確，不代表任何法規、判決、模型推理或前端功能已完成。

## 檔案

| 檔案 | 內容 |
|---|---|
| `three-layer-knowledge.schema.json` | 三層知識架構：固定法律知識庫、即時網路搜尋（新聞／輿論須標示搜尋範圍與代表性限制、不得當證據、禁止機密入公搜）、案件專屬記憶（案件隔離、歷史版本追加不覆蓋） |
| `legal-version.schema.json` | 第四章 20 個強制欄位、第十章 5 種查證狀態、版本不可覆蓋與同版 SHA-256 衝突停匯規則、舊分支狀態字串對應表 |
| `reasoning-and-debate.schema.json` | 第五章新版 12 引擎（含與 Bot 03 舊編號對照）、第六章六輪交叉攻防、第十三章 5 種執行狀態 |
| `unified-api.schema.json` | 11 條 `/api/legal/*` 契約與 Edge Function 上限限制 |
| `contract-validator.mjs` | 零外部依賴、Node 與 Deno 雙相容的驗證器 |
| `../../tests/ai-lawyer-contracts/contracts.test.mjs` | `node --test` 單元測試 |

## 關鍵規則摘要

- **20 欄**：`record_id, source_id, jurisdiction, document_type, title, citation, source_url, published_at, retrieved_at, effective_from, effective_to, version_label, license_status, verification_status, content_sha256, ingestion_status, verified_at, verified_by, created_at, updated_at`。未知值須明確填 `null` 或 `UNKNOWN`，不得推測。
- **查證狀態（第十章）**：`CONFIRMED`、`NOT VERIFIED`、`REQUIRES REVIEW`、`REJECTED`、`PENDING`。`CONFIRMED` 必須有 `verified_at`、`verified_by`、`content_sha256`。
- **版本不可覆蓋**：新版本以新 `record_id` 追加；同一版本識別（`source_id + jurisdiction + document_type + version_label`）出現不同 SHA-256 時停止自動匯入，新內容以 `REQUIRES REVIEW` / `HALTED_VERSION_CONFLICT` 隔離，既有紀錄不動。
- **12 引擎（第五章新版）**：08 法院觀點及爭點預測、09 程序時效及法律風險、10 和解協商及解決方案、11 法律文件生成及引用驗證、12 整合策略及最終覆核。
- **六輪攻防**：1 正方主張 → 2 反方攻擊 → 3 法院角度審查 → 4 證據重新檢查 → 5 策略修正 → 6 最終整合；每輪保存 input、output、citations、revision_reason、execution_status。
- **執行狀態（第十三章）**：`MODEL_AVAILABLE`、`MODEL_UNAVAILABLE`、`RULE_ONLY`、`STRUCTURAL_OFFLINE`、`REQUIRES_REVIEW`。`STRUCTURAL_OFFLINE`、`RULE_ONLY`、`MODEL_UNAVAILABLE` 不得宣稱真正的 AI 推理。
- **API 落地**：因線上 Edge Functions 已達 107 上限，改採既有 `legal-research` 多路由 `route` 分流擴充（保留舊請求相容），不新增 Edge Function。

## 與既有 PR／分支的對應關係

| 來源 | 分支 / Commit | 已完成 | 與本契約的缺口（需對齊） |
|---|---|---|---|
| PR #156 | `feature/ai-lawyer-foundation-2026-12-19` `b67c143e` → `main` | 兩份設計文件（施工基線、三層架構） | 僅文件；欄位命名不同（`version_id`、`content_hash_sha256`）；查證狀態用 `VERIFIED/NOT_VERIFIED/REQUIRES_REVIEW/BLOCKED`；12 引擎與六輪名稱語意與新版藍圖一致 |
| PR #157 | `feat/ai-lawyer-data-contracts` `651f46f3` → `feat/ai-lawyer-bot03-reasoning` | `legal-data-contract.mjs`：來源版本驗證、追加式版本、同版雜湊衝突阻擋、point-in-time 選擇、案件隔離檢查、轉 Bot 03 引用格式；測試 9/9 | 未涵蓋 20 欄中的 `ingestion_status`、`verified_at`、`verified_by`、`created_at`、`updated_at`（非必填）；查證狀態用 `VERIFIED/NOT_VERIFIED/REQUIRES_REVIEW/REJECTED`，無 `PENDING`；含 `layer` 必填 |
| Bot 02 | `feat/ai-lawyer-bot02-data` `2ff197ce` | 13 張 `ai_lawyer_*` 表草稿 migration＋down、資料層 API 規格（research/statutes/judgments/sentiment）、107 上限發現 | `ai_lawyer_statute_versions` 以 `valid_from/valid_to/official_url/source_fetched_at` 命名，缺 `verification_status`、`license_status`、`verified_at/by`、`ingestion_status` 等欄位，需在步驟 3 對齊 20 欄；migration 未套用 |
| Bot 03 | `feat/ai-lawyer-bot03-reasoning` `c4653f55` | 12 引擎骨架、六輪辯論、6 條 API 預留、測試 124/124 | 08–12 編號與名稱為舊版（08 心理及談判分析、09 辯論策略、10 法律文書、11 訴訟程序及風險、12 解決方案及策略決策）；第 4 輪為「心理及談判分析」；執行狀態用 `STRUCTURAL_OFFLINE/FREE_MODEL_LIVE`；引用查證狀態用 `VERIFIED_LOCAL_DATASET` 等 |
| Bot 04 | `feat/ai-lawyer-bot04-frontend` `9c10addd` | `ai-lawyer.html` 與前端骨架、測試 23/23 | API client 為暫定契約（health、cases、intake、voice-session、evidence）；`health`、`cases` 不在 11 條內，列為待整合項目；依第二十章，前端擴張待步驟 1–12 完成 |

## 各組待辦（對齊本契約，皆限各自分支）

- Bot 02：步驟 3 將 `ai_lawyer_*` 版本表欄位對齊 20 欄與第十章狀態；保留 down SQL。
- Bot 03：重排 08–12 引擎 ID／名稱；第 4 輪改為「證據重新檢查」；補每輪 `revision_reason`；執行狀態改用第十三章 5 種。
- Bot 04：API client 改依 `unified-api.schema.json`；暫緩前端擴張。
- PR #157：查證狀態字串改用第十章 5 種（或經 `normalizeVerificationStatus` 轉換）；補齊缺少的 5 欄。

## 執行測試

```bash
node --check modules/ai-lawyer/contracts/contract-validator.mjs
node --test tests/ai-lawyer-contracts/contracts.test.mjs
deno check modules/ai-lawyer/contracts/contract-validator.mjs
```
