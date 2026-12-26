# AIVAULT 第一基地 GitHub Actions Workflow 盤點（2026-12-26）

## 範圍與結論

- Repository：`m9wmtcb782-arch/AIVAULT`
- 基準：`main`，以 Git tree recursive listing 取得完整 workflow 路徑。
- 找到 **63 個 workflow YAML**；tree 回應未截斷。
- 本文件是第一輪盤點，不是刪除／合併授權。
- 已逐檔閱讀一批高風險／代表性 workflow；其餘尚有部分只按檔名與 workflow 名稱做初分，標為 **REQUIRES REVIEW**。不可將本文件解讀成 63 個檔案全部已逐行審查。
- 所有實際 Supabase、GitHub Pages、Storage、資料庫、secret、外部模型操作均未執行。

## 核心決策

**最終保留一個正式發布入口，不等於只保留一個 workflow 檔案。**

建議最終架構：
1. 一個受保護的正式 release workflow（唯一可對正式環境執行 deploy 的入口），具明確 allowlist、環境審批、來源 commit 固定、部署前 live-source 比對、部署後健康檢查與回滾指引。
2. 測試／CI workflow 繼續保留，但不具正式環境 deploy 權限。
3. 備份、資料庫維護、資料匯入、排程學習、天氣／資料更新等操作 workflow 分類為 Ops，不視為部署流程；它們必須維持獨立權限與人工確認，不應為追求檔案數量而刪除。
4. GitHub Pages 的原生 branch deployment 設定需另外查證；workflow `pages.yml` 只是手動 fallback，不等於唯一 Pages 發布機制。

## A. 已逐檔閱讀並確認的正式部署／發布入口

| Workflow | 實際行為 | 分類／風險 |
|---|---|---|
| `deploy-compute-coordinator.yml` | 部署 `aivault-compute-coordinator` 至第一基地 Supabase | Edge Function deploy |
| `deploy-dark-star-reading-report.yml` | 部署 `dark-star-reading-report` | Edge Function deploy |
| `deploy-ai-gateway-citymem.yml` | 先下載 live AI Gateway、比對指定 repo base，再部署 Gateway；保留 live JWT 設定 | Edge Function deploy；高風險 |
| `deploy-aivault-bot-pr.yml` | 套用 bots migration，再部署 `dark-star-ebook-ingest` | 混合 DB migration + function deploy；需拆分 |
| `deploy-dark-star-ebook-ingest.yml` | 部署 `dark-star-ebook-ingest`；檔案註解稱 single deploy workflow | Edge Function deploy |
| `deploy-agent-access-probe.yml` | 部署 `aivault-agent-access-probe` | Edge Function deploy |
| `paid-gate-deploy.yml` | check / backup / deploy 四個 TTS／影音函式；讀取 secret 名稱及 verify_jwt metadata | 手動多函式 deploy；付費閘門敏感 |
| `video-center.yml` | 手動輸入 `mode=deploy` 時部署 `dark-star-ebook-ingest`；其他模式執行影片工作 | 混合工作；重複部署入口 |
| `pages.yml` | 僅 workflow_dispatch；執行 configure-pages、upload artifact、deploy-pages | Pages 手動 fallback |
| `publish-private-pages.yml` | 手動呼叫 `.github/scripts/publish_private_pages.py`，使用 Supabase token | 私有頁面發布，需檢查腳本是否改 Storage／資料 |
| `install-darkstar-avatar.yml` | push 觸發數字人安裝腳本，可 commit/push `technical-dark-star.html` | 程式碼自動修改，不是 Supabase deploy |
| `install-dark-star-voice-button.yml` | main push 時改寫 `technical-dark-star.html` 並 commit/push | 程式碼自動修改 |
| `install-strip-diagnostic.yml` | main push 時改寫 `technical-dark-star.html` 並 commit/push | 程式碼自動修改 |
| `integrate-dark-star-emotion-avatar.yml` | main push 時改寫 realtime voice loader 並 commit/push | 程式碼自動修改 |
| `install-dark-star-realtime-voice-v2.yml` | 特定分支 push 時安裝並提交數字人語音 HTML | 程式碼自動修改 |

## B. 已逐檔閱讀的資料庫／正式資料／憑證操作工作

以下不可混同為一般程式部署；應獨立歸類為 **Ops / DB / Secret**，保留更嚴格的人工確認：

- `db-apply-ebook-visibility.yml`：手動備份、migration、資料與 Storage policy 驗證。
- `db-apply-study-books.yml`：手動套用 study-books migration。
- `db-fix-study-books-grants.yml`：會直接改資料表 grants。
- `db-maint.yml`：依輸入 step 執行 `ops/db-maint/run.py`；有 confirm 欄位，必須審查所有可用 step。
- `db-apply-golive-20261101.yml`：手動套用多個 migration，並寫入 quota config。
- `db-schema-dump.yml`：讀取 schema／function definitions，輸出 artifact；屬唯讀盤點。
- `db-check-study-books.yml`：唯讀檢查。
- `enable-signup-approval.yml`：可執行 owner／migrate／test／confirm／all 步驟；需審查腳本。
- `set-darkstar-pool-key.yml`：寫入 Supabase function secret；絕不自動執行。
- `agents-setup.yml`、`agent-degree.yml`、`agent-floor.yml`、`agent-lab.yml`、`mem-acceptance.yml`：含 migration／seed／publish／admin 等可改變資料或狀態的步驟，需逐一審查腳本。
- `national-audit-refresh.yml`：週期性抓取資料，可能 commit repository data，並在 token 可用時 upsert 第一基地資料庫。
- `pool-books.yml`：排程資料庫書架更新。
- `city-reading.yml`、`agent-watch.yml`、`agent-research.yml`、`agent-learn.yml`、`agent-degree.yml`：排程工作可能寫入資料／呼叫外部資料來源；不屬正式 deploy。
- `import-private-ebook.yml`、`import-public-ebook-json.yml`、`ebook-private-images.yml`、`upload-novel-covers.yml`：資料／Storage 匯入與上傳，屬 Ops，不是部署。

## C. 已逐檔閱讀的 CI／建置／測試／唯讀工具

- `agent-runtime-tests.yml`：離線 runtime tests。
- `ebook-privacy-tests.yml`：離線 privacy tests（假 Supabase + PGlite）。
- `dh-native-mandarin-tests.yml`、`dh81-playback-tests.yml`：數字人瀏覽器／Node tests。
- `worker-001-bridge-check.yml`：本機 mock bridge checks，不是真實 inference。
- `android-compute-worker.yml`：建置 debug APK，無正式憑證。
- `city-blender.yml`、`city-screens.yml`：render／screenshots。
- `download-compute-coordinator.yml`、`download-ebook-ingest.yml`：下載正式來源作比較，不部署。
- `worker-001-real-inference.yml`：手動下載開源模型，在 ephemeral GitHub runner 做 CPU inference；不部署、不連正式資料庫。
- `city-reading.yml` 註明 no-LLM / 0 tokens；但仍會呼叫資料讀取／寫入腳本，不能只憑名稱視為純測試。

## D. 已檢查的其他代表性工作流程

- `backend-backup.yml`：執行加密 backend backup，artifact retention 1 day。
- `backup-ai-gateway-live.yml`：下載 live gateway source、上傳 artifact、推送 backup branch；不部署，但具有 contents:write。
- `cache-dark-star-avatar.yml`、`cache-threejs.yml`：下載外部 runtime／avatar assets 並 commit/push。
- `neural-bus-ci.yml`：workflow_run observer；只有 `NEURAL_BUS_ON=1` 才送 event，可能使用 Supabase service role。
- `comm-game.yml`：人工啟動，標示 free Groq quota；需保留零成本 gate。
- `video-center-v2.yml`：人工啟動，CPU 模型流程，會寫 DB；不是 deploy。
- `town-weather.yml`：每 30 分鐘排程；依 CWA key 讀資料並執行腳本。
- `tinyfish-controlled-search.yml`：人工執行受控搜尋，使用 worker/JWT secrets，非 deploy。
- `yinxu-e2e.yml`：人工端到端工作，依 step 可能改變 ebook／TTS 等資料。

## E. 明確的觸發器／自動寫入風險

1. `install-darkstar-avatar.yml` 在 main 上目前只有排除自身 workflow 檔案的 paths-ignore；它仍會因其他 branch push 觸發。PR #487 的 docs/** ignore 尚未合併，因此 main 尚未取得該過濾。
2. 數字人相關 installer/integrator workflow 有 `contents: write`，可自動 commit/push。這些是 repository mutation workflows，不應與 Supabase deploy workflow 混為一談。
3. `deploy-aivault-bot-pr.yml` 將 DB migration 與 Edge Function deploy 放在同一 workflow，應拆開或納入有獨立 approval gates 的 release pipeline。
4. `video-center.yml` 以輸入模式切換 probe/migrate/deploy/ingest/accept，存在多種權限混合，應拆分；尤其 deploy 模式不應藏在影片作業入口。
5. `national-audit-refresh.yml` 具有週期性 DB upsert 與 git push，屬資料同步，不是程式部署。
6. `backup-ai-gateway-live.yml`、cache workflows 及 installer workflows 有 git push 權限；應列入 repository-write audit。

## F. 尚未逐行審查的 workflow

以下仍須從檔案本體、被呼叫腳本、Secrets、permissions、trigger、外部 API 逐項審查；本輪只按完整 tree 路徑／名稱初分，故標記 **REQUIRES REVIEW**：

- `agent-watch.yml`、`agent-research.yml`、`agent-learn.yml`、`agent-degree.yml`、`agent-floor.yml`、`agent-lab.yml`、`agent-setup.yml`（實際路徑為 `agents-setup.yml`）
- `city-weather` 不存在；實際為 `town-weather.yml`（已閱讀）。
- `city-* ` 以外尚未閱讀的：`city-* ` 需逐檔查腳本。
- `darkstar-real-mp4-edits.yml`、`darkstar-somatic-tests.yml`、`degree-audit.yml`、`degree-audit.yml`、`comm-game.yml`（已閱讀）、`tinyfish-controlled-search.yml`（已閱讀）、`yinxu-e2e.yml`（已閱讀）。
- `deploy-*` 的其他所有腳本依賴與 workflow concurrency / environment protection。
- `pages.yml` 之外 GitHub Pages 原生 deployment source / environment protection 設定。
- 其餘未在 B/C/D 中列為已逐檔閱讀的 workflow。

> 注意：上述 REQUIRES REVIEW 清單為工作清單，不是對這些 workflow 沒有副作用的判斷。檔名近似項目只為提醒，最終必須以完整 63 個路徑逐一核銷。

## G. 正式整併前的必要閘門

- [ ] 對 63 個 workflow 建立一列一檔的最終矩陣：trigger、branch/path filter、permissions、secrets names、外部 API、DB writes、Git writes、deploy targets、owner approval。
- [ ] 審查所有被呼叫的 scripts、SQL migrations、Deno/Node imports；workflow YAML 本身不足以判斷完整副作用。
- [ ] 核對每個 Supabase function 部署 workflow 的 function slug、project ref、`verify_jwt` 設定、live source hash。
- [ ] 將正式 deploy targets 移入唯一 release workflow；明確 allowlist，不接受任意 function slug／任意 project ref。
- [ ] DB migration 不自動併入一般 release；另設專用人工 approval 與 rollback。
- [ ] Pages native deployment source／branch protection／environment protection 確認後，才決定是否保留手動 fallback。
- [ ] 先做 PR branch validation，不觸發正式 deploy。
- [ ] 驗證零成本：不呼叫付費 API、不啟用付費試用、不拉取大型模型造成不可預期成本。
- [ ] 所有移除 workflow 的變更均需先完成呼叫者／排程／workflow_run 依賴檢查及可回復方案。

## 狀態

- 63 個 workflow path count：**CONFIRMED**
- 已逐檔閱讀的高風險／代表性 workflow：如 B/C/D 列表。
- 63 個全部逐行審查：**NOT VERIFIED / INCOMPLETE**
- 唯一正式 deploy workflow：**NOT ACHIEVED**
- 本文件沒有更改任何 production deployment、Supabase DB/RLS/secrets、Pages 設定或第二基地。
