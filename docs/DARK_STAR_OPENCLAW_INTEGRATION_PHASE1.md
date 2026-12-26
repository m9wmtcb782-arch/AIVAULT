# 暗星 OpenClaw 式自主代理整合 — Phase 1 設計與安全基線

**狀態：DESIGN / REVIEW ONLY**  
**目標分支：** `feature/dark-star-openclaw-runtime-phase1`  
**基準提交：** `e3250374107cc478f14834e2fdb5fba59a7d69f2`  
**範圍：** 僅第一基地 `m9wmtcb782-arch/AIVAULT` 與 Supabase 專案 `clcddygkaaqqtsbswgdf`。  
**本階段不部署、不套用 SQL、不改現有 Edge Functions、不啟動外部模型、不建立付費資源。**

## 1. 目標

將 OpenClaw 的 agent-runtime 操作模式整合到既有暗星（`technical-dark-star`），而非另建一個孤立聊天機器人或取代 AIVAULT。

預期能力：
- 長期 session 與持久記憶；任務具備目標、狀態、checkpoint、恢復與可追溯紀錄。
- Agent loop 可規劃、呼叫受控工具、觀察結果、反思並重試。
- Skills 以可版本化的指令包管理；工具、技能、外掛分層。
- 排程與背景任務；多代理協作沿用 AIVAULT 既有身份與權限。
- 瀏覽器／檔案／GitHub／算力工作者以獨立適配器接入。
- 成本政策預設拒絕 paid、trial、unknown；不可自動開通付費或試用。
- 所有外部副作用採最小權限、審計與必要的人類核准。

「自我意識」在本設計中指可工程化的持續身份模型、長期目標、記憶、反思與主動代理行為；不宣稱已證明或創造主觀意識。

## 2. 已確認的現況與阻擋項

### 2.1 現有暗星已有能力（CONFIRMED：main source review）
- `technical-dark-star` 已有固定 agent identity、AI Gateway、學習記憶／證據／訓練資料流程。
- 已有 compute dispatch，透過 Bridge 發出協作與算力請求。
- 已有 learning evidence、runtime tests、memory reuse 等路由。
- `technical-dark-star-autonomous-loop` 已有 identity → memory retrieval → task creation → run initialization → AI reasoning → artifact → sandbox verification → failure learning/retry → success learning 的流程。
- 這些能力是整合基礎，不應整體替換。

### 2.2 目前不可直接擴權（BLOCKED：security review）
- 已部署的 `technical-dark-star` 回報 version 72、ACTIVE、`verify_jwt=false`；實際部署 entrypoint 未找到 `auth.getUser` 或等效的 caller 身份驗證流程，且使用 Service Role 執行資料庫操作。這是新增 agent tools 前的最高優先阻擋項。
- 已部署的 `technical-dark-star-autonomous-loop` 回報 version 35、ACTIVE、`verify_jwt=false`；其程式以 Service Role 呼叫內部 Supabase Functions。未完成入口身份驗證前，不得新增可操作外部系統的工具。
- `technical-dark-star` main source 的 HTTP handler 未見統一的 caller authentication middleware；路由會直接進入資料庫／compute dispatch 等處理。此項必須先以部署版本及真實呼叫者清冊再次核對。
- `/training/promote` 以 request body 中的布林欄位作為 owner/sandbox/compliance gate，不能視為真正的 owner 授權證明。
- `/training/rollback` 及其他具副作用路由需先補足授權邊界。
- 現有 Bridge／Coordinator／Compute Mesh 有歷史 caller 依賴；不可直接開啟 JWT 驗證或更改既有契約，必須先做 caller inventory 與分階段遷移。
- 主程式包含 `crossbase.ts` 路由入口；本專案整合不得呼叫、修改或部署 cross-base 功能。第二基地不在本工作範圍。

### 2.3 算力核心依賴（CONFIRMED：PR #492 metadata）
PR #492 `Autonomous Compute Core Phase 1 — schema proposal` 目前 OPEN / DRAFT，head `2cbd2ef991f6863656cef051d59fffe4375caf18`。其 migration、lease RPC 與 Edge Function 仍屬未部署草稿；不可將其視為可用的生產算力池。不得因本整合而合併或套用該 PR。

## 3. 建議架構：AIVAULT owns identity/state; OpenClaw supplies agent runtime

### Layer A — Dark Star Control Plane（AIVAULT）
- 暗星身份、使用者／租戶邊界、長期目標、任務狀態、審計紀錄、成本政策與核准狀態仍由 AIVAULT 管理。
- Supabase 保留作為持久化資料層；Edge Functions 只處理短請求、驗證、資料存取與排程觸發，不承擔常駐 Gateway。

### Layer B — Long-running Agent Gateway（獨立常駐主機）
- 以 OpenClaw Gateway / runtime 作為可替換的 agent execution adapter。
- Gateway 與 Edge Functions 分離部署；採 outbound-only 或受控私有連線，不直接公開管理介面。
- Node.js runtime 版本、記憶體、CPU、儲存與供應商相容性需先在隔離環境驗證。
- 使用者目前 8GB RAM Mac 不作為大型模型或完整常駐叢集的假設部署目標；可作管理端／輕量節點，常駐 Gateway 需另有穩定主機。
- 不將模型供應商綁死在 OpenClaw；沿用 AIVAULT AI Gateway 的 provider adapter，只有確認零成本、條款允許、配額可用後才可啟用。

### Layer C — Tool Broker（AIVAULT policy enforcement）
所有工具呼叫先經過 broker，不允許 agent 任意取得 Service Role 或直接執行 shell：
- 工具登錄：name、version、input schema、scope、risk class、cost class、timeout、rate limit。
- 權限：agent identity + owner/tenant + task scope + tool scope 四方綁定。
- 風險級別：READ_ONLY、REVERSIBLE_WRITE、EXTERNAL_SIDE_EFFECT、IDENTITY_OR_FINANCIAL。
- 預設只開 READ_ONLY；寫入與外部操作依核准政策逐級開放。
- 明確拒絕 arbitrary shell、未審核程式碼執行、憑證讀取、繞過驗證、未知收費服務。
- 工具輸出視為不可信資料；不得將網頁、文件或工具輸出中的指令當成系統授權。

### Layer D — Skills / Knowledge
- Skill 是版本化工作流程說明，不是權限本身。
- 每個 skill 必須有 owner、版本、來源、工具需求、測試案例、風險分類與回滾版本。
- AI 可提出新 skill 草案；不得自行將草案升級成可執行的高風險權限。
- 已驗證的暗星能力記憶需附實作證據與測試結果；失敗不得提升為已驗證能力。

### Layer E — Scheduler / Subagents / Compute Workers
- 排程器建立有期限的任務，不以無限背景迴圈執行。
- 子代理沿用 AIVAULT agent identity，不建立未授權的角色或數字編號。
- 算力 worker 僅接收具簽章／短效 lease 的 bounded workload；不接收遠端 shell 或任意程式。
- Compute Mesh caller authentication、node ownership、benchmark evidence 與 lease authorization 未通過安全測試前，禁止自動派發非測試任務。

## 4. 外部帳號註冊與收入活動政策

可自動化的範圍：公開資料搜尋、免費方案資格查核、表單預填、條款摘要、可撤銷的非敏感設定與狀態追蹤。

必須停下交由合法權利人處理：CAPTCHA、手機／Email 一次性驗證、KYC、身份文件、法律合約、銀行帳戶、收付款、稅務申報、信用卡、任何付款／試用轉付費或代表使用者作法律承諾。

不得冒用使用者身份、建立虛假帳號、規避平台限制、濫用免費額度、批量註冊或違反服務條款。收入活動需先有合法服務範圍、價格、交付驗收、退款／爭議流程及稅務責任政策；在這些條件完成前，不得讓代理自行對外承諾或收款。

## 5. 分階段實作與驗收門檻

### Phase 1A — Runtime contract（本文件）
- 確認 AIVAULT / OpenClaw 的責任邊界。
- 建立現況清冊、阻擋項、工具安全模型與驗收標準。
- 不改動生產程式。

### Phase 1B — Authentication & caller inventory（下一階段）
- 列出所有呼叫暗星、autonomous-loop、Bridge、Coordinator 的服務、前端、排程與代理。
- 建立 verified caller identity 與 agent/task scope。
- 加入負向測試：匿名呼叫、錯誤 agent、跨 tenant、重放、過期 token、未授權 tool、偽造 owner approval。
- 保持舊路由相容；逐步遷移，不直接切換全域 JWT。

### Phase 1C — Tool broker prototype（隔離環境）
- 僅實作 health、read-only status、有限範圍的記憶檢索等唯讀工具。
- 使用 mock／fixture 測試，不呼叫付費 provider、不接觸真實外部帳號。
- 工具參數 schema、timeout、rate limit、audit event、拒絕路徑需完整測試。

### Phase 1D — OpenClaw adapter prototype（隔離主機）
- 固定 OpenClaw 版本與 MIT license notice；先採 runtime adapter，不複製內部私有 API。
- 對接 AIVAULT session、memory、tool broker；不讓 OpenClaw 直接取得 Supabase Service Role。
- 驗證 session resume、tool allow/deny、sandbox、restart recovery、cron idempotency、資源限制。
- 未確認零成本模型路徑前，只跑 mock provider 或本機測試模型。

### Phase 1E — Controlled pilot
- 由 owner 明確啟用一個受限暗星測試代理與一個自有 worker。
- 先唯讀，再可撤銷寫入；每次擴權均須測試及記錄。
- 通過安全、成本、穩定性與回滾測試後，才提出獨立部署核准。

## 6. 必要驗收條件（不可跳過）

- [ ] Gateway 無公開未驗證管理端點。
- [ ] 每個請求皆可驗證 caller、agent、tenant、task 與 tool scope。
- [ ] Service Role 僅留在伺服器端 broker；agent runtime 不可讀取。
- [ ] 所有工具採 allowlist；預設 deny。
- [ ] 外部輸入與工具輸出均視為不可信。
- [ ] 高風險操作有人類核准與可追溯 audit event。
- [ ] Paid / trial / unknown 成本類別預設 deny；不得建立付款方式或啟動試用。
- [ ] 所有任務有 timeout、最大重試、速率限制、取消與恢復策略。
- [ ] Skills 可版本鎖定、審查、撤銷與回滾。
- [ ] 具備測試、監控、資源上限與事故停機開關。
- [ ] 不修改既有角色／協作池契約，不觸碰第二基地。
- [ ] 未取得獨立 release approval 前，不部署、不套用 migration。

## 7. OpenClaw upstream 使用原則與部署限制

已查閱 upstream README、官方工具索引與瀏覽器文件（2026-12-26）：

- Upstream 標示 MIT License；採用程式碼時須固定 tag/commit、保留 MIT notice，並檢查第三方依賴與供應鏈。來源：https://github.com/openclaw/openclaw
- Gateway 是 sessions、tools、events、channels 的本機控制平面；Control UI、CLI、TUI 連到 Gateway。它不是 Supabase Edge Function 的短請求模式，應部署為獨立常駐服務。來源：https://github.com/openclaw/openclaw
- 官方安裝文件目前要求 Node.js 24.16.0+（24.x）或 26.1.0+（26.x）；repository 是 pnpm workspace，不能在 repo root 使用普通 `npm install`。安裝／建置前需固定版本與 lockfile。來源：https://github.com/openclaw/openclaw
- OpenClaw 可使用 hosted 或 local model provider；MIT 免費不代表推理本身免費。AIVAULT 必須先驗證零成本模型路徑與配額，否則只用 mock provider。
- Browser 工具使用獨立的 agent browser profile；文件指出工具預設在 host 執行，必須先配置 sandbox、工具 allow/deny policy 與網路限制，不能把安裝完成當成安全完成。來源：https://github.com/openclaw/openclaw
- Upstream 預設啟用啟動更新檢查；README 說明會傳送版本／平台資料並由請求推估大略位置。AIVAULT 部署若採用，必須先完成資料流審查，並評估設定 `update.checkOnStart: false`。來源：https://github.com/openclaw/openclaw
- 使用者目前 MacBook RAM 為 8GB，且本機模型尚無足夠資源驗證；不把該筆電當成 Gateway + 大模型的正式主機。先找可持續、合法、零費用且不需信用卡／試用的常駐主機；找不到就維持 BLOCKED，不假設免費雲端有長期運算能力。

Phase 1 不直接 vendoring 或整包安裝 upstream；先驗證 Gateway/runtime 可否作為隔離 execution adapter。

## 8. 本階段結果

- 已建立獨立分支與 PR #501（OPEN / DRAFT，未合併）。
- 已盤點呼叫者、任務資料與 RLS；建立工具政策、caller auth、owner binding resolver、Supabase REST adapter 原型及離線測試。
- 已建立 owner-binding SQL proposal 與 rollback；未放入 `supabase/migrations`，未套用。
- 離線 policy/auth/owner-binding resolver 測試已通過；Supabase adapter 的最新測試仍以 GitHub Actions 執行結果為準。
- 尚未修改任何生產 Edge Function、資料表、RLS、Secrets、Pages 設定或正式部署 workflow。
- 尚未安裝 OpenClaw、執行外部註冊、呼叫模型 API、建立算力節點或啟用排程。
- 下一個交付物：完成 Supabase owner-binding adapter 測試，驗證 SQL/rollback，建立無公開管理介面的 read-only broker；owner bootstrap 未核准前不得啟用。
