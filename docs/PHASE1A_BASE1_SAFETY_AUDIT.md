# Phase 1A Base 1 安全稽核

稽核對象：`origin/main` `a758e40e4c7c274bc44b5675860ee3b4f6c0f869`。
本文件只做唯讀靜態盤點，沒有修改 `origin/main` 既有檔案，也沒有部署。
密鑰掃描只記錄檔名、行號、樣式類別與風險等級，不記錄任何實際值。

## 1. GitHub Actions 部署工作流

`origin/main` 的 `.github/workflows/` 共有 63 個檔案。

GitHub Pages：
- `.github/workflows/pages.yml` 只接受 `workflow_dispatch`，使用 `actions/deploy-pages`。
- 該檔註解寫明：推送到 `main` 時由 GitHub Pages 原生分支部署處理，這個 workflow 是手動備援。
- 因此 Pages 不是「只有一個部署入口」。原生分支部署不在 workflow 檔內，本次沒有讀取 GitHub 設定，狀態為 NOT VERIFIED。

會執行 `supabase functions deploy` 的 workflow：
- `.github/workflows/deploy-agent-access-probe.yml`：`workflow_dispatch`，部署 `aivault-agent-access-probe`。
- `.github/workflows/deploy-ai-gateway-citymem.yml`：`workflow_dispatch`，部署 `ai-gateway`。
- `.github/workflows/deploy-aivault-bot-pr.yml`：`workflow_dispatch`，部署 `dark-star-ebook-ingest`。
- `.github/workflows/deploy-compute-coordinator.yml`：`workflow_dispatch`，以及 `push` 且路徑符合 `supabase/functions/aivault-compute-coordinator/**`。沒有限制分支。
- `.github/workflows/deploy-dark-star-ebook-ingest.yml`：`workflow_dispatch`，以及 `push` 到 `main` 且路徑符合該函式。
- `.github/workflows/deploy-dark-star-reading-report.yml`：`workflow_dispatch`，以及 `push` 且路徑符合該函式。沒有限制分支。
- `.github/workflows/paid-gate-deploy.yml`：`workflow_dispatch`，可部署多個函式。
- `.github/workflows/video-center.yml`：`workflow_dispatch`，`mode == deploy` 時部署 `dark-star-ebook-ingest`。

重複部署風險：
- `dark-star-ebook-ingest` 可由 3 個 workflow 部署：`deploy-dark-star-ebook-ingest.yml`、`deploy-aivault-bot-pr.yml`、`video-center.yml`。
- `deploy-compute-coordinator.yml` 與 `deploy-dark-star-reading-report.yml` 的 `push` 沒有 `branches: [main]`，非 main 分支若改到對應路徑，也可能觸發部署。這是設定風險，本次沒有實際觸發。

手動資料庫變更 workflow，皆為 `workflow_dispatch`：
- `.github/workflows/db-apply-ebook-visibility.yml`
- `.github/workflows/db-apply-golive-20261101.yml`
- `.github/workflows/db-apply-study-books.yml`
- `.github/workflows/db-fix-study-books-grants.yml`
- `.github/workflows/db-maint.yml`

其餘 workflow 是測試、快取、備份、下載、匯入或排程作業，沒有看到 `functions deploy` 或 `deploy-pages`。

結論：不是只有單一部署 workflow。重複部署風險存在，狀態 CONFIRMED（靜態讀取 workflow 內容）。

## 2. 免費配額用盡時是否靜默改走付費 API

`supabase/functions/ai-gateway/index.ts`：
- 第 1137 到 1162 行：自動順序只使用免費的 gemini 與 groq。
- 付費 grok 只有在呼叫端明確要求 grok 或 xai，且付費授權允許 `gateway_grok_explicit` 時，才排入順序。
- 第 1157 到 1159 行：明確要求 grok 但未授權時回傳拒絕。
- 第 4868 到 4871 行：迴圈中再次檢查，未授權的 grok 會被跳過。
- 第 183 行是 `api.x.ai` 端點常數，屬於明確呼叫路徑，不是免費失敗後的自動降級。

`supabase/functions/aivault-tts/index.ts`：
- 第 46 到 57 行：付費 TTS（google / openai / elevenlabs）只在明確指定且付費授權允許時使用。`auto` 不會自動選付費供應商。
- 第 83 行是 OpenAI TTS 端點，屬於明確指定路徑。

`supabase/functions/fish-tts/index.ts`：
- 第 18 到 19 行：未授權 `fish_tts` 時回 403。
- 第 47 行呼叫 Fish Audio 端點。這是直接呼叫該函式時才發生。

前端魚語音：
- `ebook/aivault-audiobook-20261013.js` 第 28 到 33 行：Gemini 語音遇到 429 時重試或丟出錯誤，沒有改呼叫 Fish。
- 同檔第 45 到 46 行：只有使用者選擇不是 gemini 時才呼叫 `fish-tts`。
- `ebook/aivault-precise-select-tts.js` 第 273 到 276 行，以及 `ebook/aivault-speak-unfreeze.js` 第 114 到 117 行：只有 `useFish()` 為真時才使用 Fish。
- `technical-dark-star-my-voice.js` 第 5 行指向 `fish-tts`，第 13 行以使用者開關決定是否使用。

Kling 出現在說明或研究文字，例如 `supabase/functions/dark-star-ebook-ingest/agents.ts` 第 41、70 行。本次沒有看到免費配額失敗後自動改呼叫 Kling 的鏈。

結論：在已檢查的 gateway、TTS 與魚語音路徑中，沒有發現免費 429 之後靜默改走付費 API 的鏈。明確指定的付費端點仍然存在。狀態 CONFIRMED（靜態程式碼）。正式環境的實際配額行為 NOT VERIFIED。

## 3. 核心角色與既有功能

以下路徑存在於 `origin/main`。這只證明檔案存在，不證明線上功能正常。

暗星：
- `technical-dark-star.html`
- `aivault-dark-star-digital-human.html`
- `supabase/functions/technical-dark-star/index.ts`
- `assets/dark-star/technical-dark-star-avatar.glb`

曙光：
- `dawn-light.html`
- `dawn-light-runtime.js`
- `dawn-light-live-voice.js`
- `supabase/functions/dawn-light-vision/`
- `darkstar-dawn-duo.html`

天衡：
- `supabase/functions/tianheng-stock-reasoning/index.ts`
- `modules/tianheng-blind-sim/README.md`
- `data/tianheng/README.md`

魚語音：
- `supabase/functions/fish-tts/index.ts`
- `ebook/aivault-fish-tts.js`

協作池：
- `aivault-town.html`
- `aivault-agent-collaboration.html`
- `ebook/aivault-pool-shelf.js`
- `.github/workflows/pool-books.yml`

狀態：檔案存在 CONFIRMED。線上頁面與函式行為 NOT VERIFIED。

## 4. 前端追蹤檔案硬編碼密鑰掃描

範圍：`origin/main` 上的 `.html`、`.js`、`.mjs`、`.ts`、`.css`，排除 `supabase/functions/`、`backups/`、`tests/`。共掃描 895 個檔案，命中 85 筆。

JWT：
- 前端命中的 JWT 經 payload 角色判斷，全部是公開的 Supabase `anon` 角色。風險 INFO。
- 代表位置包括 `aivault-town.html` 第 7 行、`aivault-login.html` 第 128 行、`ebook/aivault-ebook-lib.js` 第 6 行。
- 前端沒有發現角色為 `service_role` 的 JWT。

`service_role` 字樣：
- `aivault-task001-review-viewer.html` 第 35、63 行只是文字提及，不是 JWT。風險 LOW。
- 其他提及位於服務端或測試檔，不列入前端硬編碼金鑰。

`sk-`：
- 前端命中的 `sk-` 前一個字元都是英數字，屬於較長識別字的一部分，不是獨立的 `sk-` 金鑰。風險 INFO（誤判）。
- 位置：`ai-tax-jarvis-command.html` 第 403、2565 行；`aivault-royal-library-v3.2-test.html` 第 188 行；`ebook/aivault-ask-mic.js` 第 83 行；`modules/tianheng-blind-sim/browser/risk-backtest-panel.mjs` 第 4 行；`royal-library.css` 第 68 到 71 行；`royal-library.js` 第 561、562 行；`worker-001-lightweight-engine.html` 第 1 行。

`gsk_`：
- 前端範圍沒有命中。
- 測試檔 `services/causal-engine/test/causal.test.mjs` 第 15 行、`services/experience-memory/test/memory.test.mjs` 第 15 行有 `gsk_` 樣式。這些不在前端範圍。是否為真實金鑰 NOT VERIFIED，因為本次不輸出值。

`AIza`、`ghp_`、`xai-`：
- 前端掃描沒有命中。

## 5. 誠實狀態

| 項目 | 狀態 |
|---|---|
| 63 個 workflow 的靜態盤點 | CONFIRMED |
| 不是只有單一部署 workflow；ebook ingest 有 3 個部署入口 | CONFIRMED |
| GitHub Pages 原生分支部署的實際設定 | NOT VERIFIED |
| 免費配額失敗後沒有靜默改走付費 API（已檢查路徑） | CONFIRMED（靜態） |
| 正式環境配額行為 | NOT VERIFIED |
| 核心角色檔案存在 | CONFIRMED |
| 核心角色線上功能完好 | NOT VERIFIED |
| 前端 anon JWT 與 sk- 誤判分類 | CONFIRMED |
| 合併與部署 | BLOCKED（需開創者核准） |
