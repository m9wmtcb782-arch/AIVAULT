# AIVAULT 第一基地 GitHub Actions Workflow 盤點（2026-12-26）

## 範圍與結論

- Repository：`m9wmtcb782-arch/AIVAULT`
- 基準：`main`，以 Git tree recursive listing 取得完整 workflow 路徑。
- 找到 **63 個 workflow YAML**；tree 回應未截斷。
- 本文件是第一輪盤點，不是刪除／合併授權。
- **63/63 workflow YAML 本體均已完成初步閱讀**；但 workflow 呼叫的 scripts、SQL、imports、外部 API、Secrets 使用方式與執行紀錄尚未全部完成審查。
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

## F. 最後 3 個 workflow YAML 檢查結果

本輪已補讀最後 3 個 workflow，故目前 **63/63 workflow YAML 本體均已開啟檢視**：

- `darkstar-real-mp4-edits.yml`：手動產生影片剪輯 artifact；不部署、不寫正式 DB。
- `darkstar-somatic-tests.yml`：Dark Star somatic regression tests；不部署。
- `degree-audit.yml`：呼叫 degree audit 腳本，使用 Supabase token 讀取資料並加密上傳 artifact；workflow 本體未顯示 DB 寫入或部署。

**重要限制：** 63/63 只代表 workflow YAML 本體完成初步閱讀，不代表其呼叫的 scripts、SQL、imports、外部 API、Secrets 使用方式及執行紀錄均已審查。所有 transitive dependencies 仍須逐項檢查，特別是帶有 `migrate`、`publish`、`seed`、`admin`、`deploy`、`ingest`、`apply` 等模式的腳本。

此外，GitHub Pages 原生 deployment source／branch protection／environment protection 設定尚未確認；63 個 workflow 的歷史執行頻率與實際是否啟用也尚未完整統計。

## G. 正式整併前的必要閘門

- [x] 對 63 個 workflow YAML 完成初步閱讀；完整副作用矩陣仍待 transitive script audit：trigger、branch/path filter、permissions、secrets names、外部 API、DB writes、Git writes、deploy targets、owner approval。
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
- 63 個 workflow YAML 本體初步閱讀：**CONFIRMED 63/63**；scripts／SQL／imports／外部 API／Secrets 依賴審查：**INCOMPLETE**
- 唯一正式 deploy workflow：**NOT ACHIEVED**
- 本文件沒有更改任何 production deployment、Supabase DB/RLS/secrets、Pages 設定或第二基地。


## H. First transitive-script audit — high-risk findings

The following scripts were opened after the YAML review. This is a targeted first pass, not a complete dependency closure.

### Confirmed script behavior

- `ops/db-maint/run.py`: despite the generic workflow description, the current script's `STEPS` map contains only `health`. It performs project/health checks and a lightweight SELECT; it does not currently expose destructive maintenance steps. Keep this fact tied to the current script version; re-review if the script changes.
- `.github/scripts/enable_signup_approval.py`: privileged production Auth/DB workflow. Depending on STEP, it can set a hardcoded owner's app_metadata role/approval, apply signup migration, create and delete test Auth users, mint a temporary owner magic-link session, and PATCH Auth config `mailer_autoconfirm=false`. **Do not run `STEP=all` or any mutating mode without a separately reviewed plan and explicit approval.** No such action was run.
- `.github/scripts/agents_setup.py`: `migrate` applies a pool-agent migration; `publish` decrypts private HTML and upserts private page rows; `seed`/ `test` / `all` obtains service-role credentials in-job, creates a temporary Auth user with `app_metadata.role=admin`, can seed agents and run commands through `dark-star-ebook-ingest?feature=agents`, and deletes the temporary user afterward. **The workflow's default input is `all`; never run by default.**
- `.github/scripts/agent_floor_setup.py`: modes include DB migrations, service-role grants, private-page publish/restore, backups, test writes, agent task cycles, and a `pgcron` mode that creates/updates a Vault secret and schedules jobs. It also calls the agents feature and can execute Groq-backed work. This is a privileged operations runner, not a harmless installer. No mode was run.
- `.github/scripts/degree_setup.py`: modes include migration and encrypted question-bank import, exam row writes, learning/placement cycles, calls to the `dark-star-ebook-ingest?feature=degree` service-role path, and a `pgcron` mode that writes a Vault secret and schedules learning/placement jobs. The scheduled `agent-degree.yml` invokes `cycle`; verify the existing schedule and free-quota policy before changing it. No workflow or model call was triggered by this audit.
- `.github/scripts/video_center.py`: `migrate` applies migrations; `ingest` writes video asset/segment/access rows and calls Whisper via the existing feature route; `accept` writes evaluation rows and optionally invokes Gemini if `GEMINI_SPOT=1`; workflow input `mode=deploy` deploys `dark-star-ebook-ingest`. Keep deploy, data ingest, and model acceptance separated. No video/model/deploy action was run.
- `.github/scripts/publish_private_pages.py`: applies a migration and upserts private page HTML into `aivault_private_pages`; this is a data publication operation, not just a Pages build.
- `.github/scripts/pool_books.py`: writes only `aivault_pool_books*` as documented, but its modes include migration and data writes/deletes for that subsystem. Preserve the separation from user ebook tables; no execution performed.
- `.github/scripts/lab_run.py`: obtains a service-role key inside the runner and calls the agents' degree feature for experiment start/report; generated code is executed in a Docker sandbox with `--network none`, read-only source mount, resource limits and no credentials inside the container. The outer runner still has credentials and writes task/evidence through the feature route.
- `.github/scripts/national-audit/load_supabase.py` is referenced by the scheduled refresh workflow, but was not found at the guessed `.github/scripts/` path; actual path is `scripts/national-audit/load_supabase.py` and still requires separate review.

### Workflow default-input warnings

- `agents-setup.yml` defaults to `STEP=all`, a high-privilege combination of migration, private-page publication, seed and test.
- `agent-floor.yml` defaults to `cycle`; its script supports many more powerful modes than the workflow's description suggests.
- `agent-degree.yml` defaults to `cycle` and is scheduled; its script can call the agent feature and consume provider quota.
- `enable-signup-approval.yml` defaults to `owner`; do not change the input to `all` or `migrate` without owner approval and a migration/rollback review.
- `video-center.yml` defaults to `probe`, but exposes `migrate`, `deploy`, `ingest`, and `accept` modes.

These workflow runners should not be collapsed into the single code-release workflow. They need an Ops control plane with explicit action allowlists, least-privilege credentials, per-mode approvals, audit logs and zero-cost enforcement.



### Additional script checks

- `scripts/national-audit/load_supabase.py`: builds transactional SQL batches that upsert dataset metadata/findings and **delete then replace parsed rows for the selected dataset IDs**. The scheduled `national-audit-refresh.yml` is therefore a production data-sync job with destructive replacement scoped to selected dataset IDs, not a read-only refresh. Its current workflow only invokes `--apply` when `SUPABASE_ACCESS_TOKEN` is present; otherwise it logs BLOCKED and exits without the DB upsert. Do not run it as a generic release job.
- `.github/scripts/degree_audit.py`: read-only SQL inspection, but collects broad agent/lineage/degree/answer/task/member/registry/roster/cron metadata, including row-level records, then encrypts the resulting JSON before artifact upload. Treat the artifact as sensitive operational data even though the script does not write DB rows.
- `ops/db-maint/run.py` currently implements only `health`; the workflow input may look generic, but any other step name currently fails lookup rather than running hidden maintenance SQL.



## I. Supabase release consolidation — confirmed conflicts

The current `main` branch contains **at least eight workflow files that can deploy Supabase Edge Functions**. This count is based on the actual YAML commands inspected in this pass, not file names alone:

1. `deploy-compute-coordinator.yml` → `aivault-compute-coordinator`; push on function source path and manual dispatch; explicitly uses `--no-verify-jwt`.
2. `deploy-dark-star-reading-report.yml` → `dark-star-reading-report`; push on function source path and manual dispatch; explicitly uses `--no-verify-jwt`.
3. `deploy-ai-gateway-citymem.yml` → `ai-gateway`; manual dispatch; downloads live source and refuses if it differs from a selected repo base, then reads current `verify_jwt` and deploys.
4. `deploy-aivault-bot-pr.yml` → runs a database migration through Supabase Management API, then deploys `dark-star-ebook-ingest`; migration and function release are coupled in one job.
5. `deploy-dark-star-ebook-ingest.yml` → `dark-star-ebook-ingest`; main push on function path and manual dispatch; JWT verification remains on.
6. `deploy-agent-access-probe.yml` → `aivault-agent-access-probe`; manual dispatch.
7. `paid-gate-deploy.yml` → can deploy four TTS/video functions; also has check and backup modes; manual dispatch.
8. `video-center.yml` → its `mode=deploy` branch also deploys `dark-star-ebook-ingest`; the same workflow also exposes migration, ingest, and acceptance modes.

### Important conclusions

- The comment in `deploy-dark-star-ebook-ingest.yml` saying “single deploy workflow” is not globally true for the repository. There are multiple function deploy workflows.
- `dark-star-ebook-ingest` has at least three separate release paths: `deploy-aivault-bot-pr.yml`, `deploy-dark-star-ebook-ingest.yml`, and `video-center.yml`. These are competing deployment entry points for the same function.
- The coordinator and reading-report deploy workflows hardcode `--no-verify-jwt`; this matches neither a blanket policy nor a safe default. The target's current runtime auth design must be reviewed before any consolidated deploy preserves or changes this setting.
- `deploy-ai-gateway-citymem.yml` is more defensive than a blind deploy because it compares live source to a pinned repo base, but its input `base` is caller-controlled. A future release workflow should allow only reviewed commit SHAs/tags and should not accept arbitrary project refs or function slugs.
- `paid-gate-deploy.yml` reads secret names only in check mode, but the deploy path can change four production functions. Its check/backup/deploy modes should remain separate from normal code release or be implemented as explicit protected release targets.
- `pages.yml` is a separate manual GitHub Pages deployment fallback. The claim that native branch deployment handles main pushes is a comment in the workflow; GitHub Pages settings have not been independently verified.
- `publish-private-pages.yml` is not a GitHub Pages build/deploy. Its script applies a DB migration and upserts private HTML rows into `aivault_private_pages`; classify it as private-content publication / DB Ops.

### Recommended release design

Do not delete or rewrite the eight workflows yet. First create a release matrix and verify each function's live source, current `verify_jwt`, imports, secrets, callers and rollback artifact. Then create one protected Supabase release workflow with a strict function allowlist and per-target policy. Migrate one function at a time, prove the new workflow is equivalent, and only then disable duplicate legacy triggers. Keep DB migrations and private-page publication outside the normal release path. Keep Pages deployment separate unless the user explicitly wants Supabase and Pages releases to share one orchestrator.


## J. Workflow trigger regression observed during this audit

Six documentation-only commits on branch `audit/workflow-inventory-20261226` each triggered `Install Dark Star Digital Human` because the current `main` version of `install-darkstar-avatar.yml` ignores only changes to its own workflow file, not `docs/**`.

Runs: `51869400149`, `51869435956`, `51869470756`, `51869546391`, `51869577278`, `51869750084`. All six completed successfully. Each log reported `avatar (orb version) already installed` and the staged-diff check exited with no change; no new avatar commit was created by these runs.

This confirms the current workflow has an unnecessary docs-push trigger. PR #487 proposes a `docs/**` path ignore, but that change remains OPEN/DRAFT and is not active on `main`. Do not describe the trigger as fixed until the path filter is merged and validated.


## K. Scheduled AI/provider and data-write jobs — zero-cost gate

The workflow YAML and referenced scripts show several recurring jobs that can call model-backed feature routes or mutate production data. Their actual current provider allowlist, secrets, feature flags and runtime usage were not read during this source audit; therefore **zero-cost operation is NOT VERIFIED**.

- `agent-learn.yml`: runs every 10 minutes. It invokes `degree_setup.py` with `STEP=learnround`; the script calls `daily_plan`, `learn_round`, and `triage` through `dark-star-ebook-ingest?feature=degree`. This is not merely a no-LLM fetch. It can perform model-backed learning/triage and write learning records.
- `agent-degree.yml`: runs every 30 minutes. For scheduled events, its workflow sets `MINUTES` to 18 when no dispatch input exists, and `STEP` falls back to `cycle`. The script repeatedly calls `feature=degree`, records learning/placement/exam activity and includes Groq rate-limit handling. The schedule can therefore execute a lengthy model-backed cycle.
- `agent-research.yml`: runs every 30 minutes; calls `feature=research`, seeds work, and loops research tasks for the configured duration. Provider quota and actual spend are not verified.
- `agent-watch.yml`: runs daily and downloads/processes video, using the degree feature route and media/ASR/vision processing. Provider billing/quota is not verified.
- `agent-floor.yml`: manual only, but default `cycle` calls the agents feature in a loop; the script explicitly handles Groq rate limits. Do not treat it as a harmless status check.
- `video-center.yml`: manual only, but `ingest` can call Whisper and `accept` can optionally call Gemini when `GEMINI_SPOT=1`; the same workflow also exposes migration and deploy modes.
- `national-audit-refresh.yml`: weekly data refresh; the loader creates transactional SQL batches that upsert metadata/findings and delete/replace parsed rows for selected dataset IDs. This is a production data-sync write, not a read-only refresh.
- `pool-books.yml`: every three hours, updates its own `aivault_pool_books*` tables; keep separate from user ebook tables.
- `city-reading.yml`: every 30 minutes; workflow label says no-LLM/0 tokens, but it still invokes a script that reads/writes production data. Verify the script and actual execution before relying on the label.
- `town-weather.yml`: every 30 minutes; external CWA/JMA data ingestion and DB update.

**Zero-cost rule:** do not start, re-run, or broaden any of these scheduled/provider-backed jobs as part of deployment consolidation. Before claiming zero spend, verify the provider allowlist and runtime gates from safe metadata only, then inspect recent usage records without exposing keys. No model/provider call was made by this audit. Do not disable existing schedules or change feature flags without a separate explicit release decision, because that could alter current agent behavior.


## L. Production deploy workflows currently lack main-only restrictions

The current `main` versions of two production Supabase deploy workflows have `push.paths` filters but **no `push.branches` restriction and no job-level branch guard**:

- `deploy-compute-coordinator.yml`
- `deploy-dark-star-reading-report.yml`

Both deploy directly to project `clcddygkaaqqtsbswgdf` and explicitly pass `--no-verify-jwt`. Based on the YAML, a push to any branch in this repository that changes the matching function directory can trigger a production deployment. Actual exploitation or a non-main deployment was not tested.

PR #489 adds both `branches: [main]` and a job-level `if: github.ref == 'refs/heads/main'` guard to these two workflows. **PR #489 remains OPEN/DRAFT; the guards are not active on main.** This is a high-priority release-safety fix, but do not merge it blindly: validate the intended manual-dispatch behavior from main, ensure the two function deploy targets' JWT policy is separately reviewed, and verify no required release workflow depends on non-main deployment.

Until the guard is merged and validated, treat these two workflows as **BLOCKED for use from feature branches**. No deploy was run as part of this audit.


## M. Additional manual-dispatch release and publication guard review

A direct read of the remaining deployment workflow YAML on `main` confirms these additional controls are absent or incomplete:

- `deploy-ai-gateway-citymem.yml`: manual dispatch has no main-only job guard. It compares the downloaded live `ai-gateway/index.ts` with the caller-supplied `base` commit, then reads the live `verify_jwt` metadata and deploys. The source comparison is useful, but the input is not restricted to an approved immutable release SHA/tag, and the comparison shown covers the entrypoint file rather than the full dependency closure.
- `deploy-agent-access-probe.yml`: manual dispatch has no main-only job guard. The deploy command omits an explicit `--no-verify-jwt`, but the resulting live JWT setting was not queried in this audit.
- `deploy-aivault-bot-pr.yml`: manual dispatch runs a database migration through the Supabase Management API and then deploys `dark-star-ebook-ingest`; no main-only job guard is present. This remains a coupled DB+function release path.
- `deploy-dark-star-ebook-ingest.yml`: push trigger is limited to `main`, but manual dispatch has no job-level main guard; a manual run can be selected against another ref. Do not treat the push filter as a complete manual-release restriction.
- `paid-gate-deploy.yml`: manual check/backup/deploy modes have no main-only job guard. The deploy mode can publish four TTS/video functions. Its check mode prints secret names only, not secret values; no mode was executed.
- `video-center.yml`: manual mode selector includes `deploy`, `migrate`, `ingest`, and `accept`; no main-only job guard. Keep this workflow blocked from release consolidation until the modes and their permissions are separated.
- `pages.yml`: manual Pages fallback has a protected `github-pages` environment declaration, but the actual environment required-reviewer settings and native Pages branch source have not been inspected. Do not assume those settings enforce approval until verified.
- `publish-private-pages.yml`: manual workflow calls a script that applies a migration and upserts private-page HTML rows; it is a production data-publication/DB operation, not a GitHub Pages deployment. No main-only guard is present in the workflow YAML.

### Guard scope

PR #489 only adds main-only guards to `deploy-compute-coordinator.yml` and `deploy-dark-star-reading-report.yml`. It does **not** address the manual-dispatch workflows listed above. The eventual release design must decide explicitly whether manual dispatch is allowed only from `main`, or whether a protected immutable release ref is allowed. In either case, validate the checked-out SHA, target project ref, function allowlist, current JWT policy, dependency closure, and rollback artifact before deployment.

### Current disposition

- No workflow was dispatched or run by this audit.
- No production function, database, Pages setting, secret, or feature flag was changed.
- Manual-dispatch workflows with production write/deploy behavior remain **NOT APPROVED FOR CONSOLIDATION OR EXECUTION** until their source-ref and permission controls are reviewed.


## N. Deploy-target dependency closure review (static, partial)

A static import-path review was performed against the repository `main` sources for the nine function targets covered by the deployment workflows in this inventory:

- `aivault-compute-coordinator`
- `dark-star-reading-report`
- `ai-gateway`
- `dark-star-ebook-ingest`
- `aivault-agent-access-probe`
- `aivault-tts`
- `fish-tts`
- `dawn-light-video`
- `dawn-light-photo-video`

All nine entrypoint files were found. Their relative imports were enumerated, and the first-level referenced files inspected in this pass were found in the repository. Further recursive checks confirmed several nontrivial chains, including:

- `ai-gateway/index.ts` -> `origin-edge.ts` -> `origin-cpu.mjs`.
- `dark-star-ebook-ingest/index.ts` -> `floor.ts`, `degree.ts`, `agents.ts`, `research.ts`, and other modules; these modules cross-reference additional files such as `orders.ts`, `city.ts`, `mem.ts`, `comm.ts`, `learn10.ts`, `triage.ts`, `watch.ts`, `plans.ts`, `special.ts`, `lab.ts`, `specialstudy.ts`, `holiday.ts`, and `causal.ts` -> `causal-core.mjs`.
- The ebook-ingest tree also references sibling function directories, including `dark-star-photo-solve` and `aivault-bot-pr`; the photo-solve tree references its legal-research/legal-citation modules and shared ebook access helper.
- The compute coordinator imports its task-access, tensor-pipeline, GPU benchmark, neural-bus, and inference-verification modules.

### Limits and release implications

This is a static repository path-existence review, **not** a complete Deno bundle or runtime validation. It does not establish that Supabase CLI packages every cross-function relative import into the target deployment bundle, that remote JSR/npm imports resolve in the runner, that Deno permissions and environment variables are correct, or that database objects and external services are available. No `deno check`, bundle, test, deployment, or live function invocation was run.

The AI Gateway manual deployment workflow's live-source comparison still checks only `ai-gateway/index.ts`, not its transitive dependency closure. A safe release gate must compare the full deployable source/dependency set (including lock/config files and cross-directory imports) against an approved immutable commit, or build and attest a reproducible deployment artifact.

The `dark-star-ebook-ingest` dependency graph is materially broader than its entrypoint and includes cross-function directory imports. Before treating it as a standalone deploy target, validate the Supabase CLI bundling behavior for those imports using a non-production/local bundle check, then test the resulting artifact without invoking paid providers or mutating production data.

### Current disposition

- Static relative import paths inspected in this pass were found; complete transitive closure remains **PARTIAL / NOT VERIFIED**.
- Deno bundling, remote dependency resolution, runtime compatibility, and cross-function import packaging remain **REQUIRES TEST**.
- No production function, database, RLS, secret, Pages setting, or second-base resource was changed by this review.


## O. Repository branch protection and release environment visibility

A read-only GitHub metadata check was performed for `m9wmtcb782-arch/AIVAULT`:

- Repository metadata confirms the default branch is `main`, visibility is public, and the repository is not archived.
- The repository rulesets endpoint returned an empty list (`[]`) at the time checked. This confirms no rulesets were returned by that endpoint; it does not by itself prove that every legacy branch protection or organization-level policy is absent.
- The branch protection endpoint for `main` returned HTTP 403 `Resource not accessible by integration`. Therefore legacy branch protection requirements (required PR reviews, status checks, force-push/deletion restrictions, linear history, etc.) are **NOT VERIFIED**. Do not infer that protection is absent or present from this 403.
- Repository Pages settings, Actions environment reviewer configuration, and Actions permissions endpoints were not available through the permitted read interface in this audit. Their settings remain **NOT VERIFIED**.
- PR #489 remains OPEN/DRAFT at the time of this check. Its main-only guards are not active on `main`.

### Release gate implications

Before formalizing the single release workflow, an authorized repository administrator must verify in GitHub Settings:

1. Branch protection / rules for `main`: PR requirement, required reviews, required status checks, force-push/deletion restrictions, and bypass actors.
2. The `production` (or chosen release) GitHub Environment: required reviewers, wait timer if used, deployment branch/tag restrictions, and bypass permissions.
3. GitHub Pages native source/branch settings and the `github-pages` environment protection configuration.
4. Actions workflow permissions and allowed actions policy.

Until those controls are verified, mark protected-main and environment approval assumptions **NOT VERIFIED**. Do not merge release guard PRs or dispatch production workflows on the assumption that external protections already exist.

No settings were changed and no deployment was run.
