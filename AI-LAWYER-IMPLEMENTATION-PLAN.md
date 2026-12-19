# AIVAULT AI 律師｜第一階段施工基線

日期：2026-12-19  
施工分支：`feature/ai-lawyer-foundation-2026-12-19`  
正式環境：第一基地 `m9wmtcb782-arch/AIVAULT` / Supabase `clcddygkaaqqtsbswgdf`

## 1. 本階段邊界

- 只在第一基地施工；不讀寫第二基地 `NL13741619-commits/homework-helper`。
- 不修改暗星、曙光、天衡、既有協作池角色或既有函式。
- 不關閉 RLS，不把 service-role key 放進瀏覽器，不把任何密鑰寫入 Git。
- 零支出：不建立 Supabase 專案/分支、不開付費 API、不購買模型、語音、數字人或雲端服務。
- 所有新功能先在 GitHub 獨立分支開發；未經驗收不合併 main、不部署正式 Edge Function。
- 不虛構法條、判決、當事人事實、測試結果或數字人能力；未驗證項目明確標示。

## 2. 目前盤點到的既有基礎（2026-12-19）

### GitHub 前端與素材
- 已有 `ai-tax-law.html`，但頁面自述為本機教學模擬，並非 AI 律師服務。
- 已有 `digital-human-real/` 的人像表情圖、中文 viseme 對照表及表情播放頁；這些目前屬 2D 圖像/影格方案，不能宣稱是真正 3D 真人數字人。
- 已有多個數字人、語音前端及相關素材；必須挑選可授權、可用、相容 iOS Safari 的現成資產，不得重做或覆蓋暗星的語音介面。
- 目前尚未確認有可用的真人 3D 模型（VRM/GLB/GLTF）及可在 iPhone Safari 穩定即時驅動的臉部 blendshape。

### Supabase
- 專案狀態：`ACTIVE_HEALTHY`；PostgreSQL 17.6.1；Tokyo（`ap-northeast-1`）。
- 已有法律資料表：`dark_star_legal_sources`、`dark_star_legal_sections`、`dark_star_legal_citations`、`dark_star_legal_ingestion_runs`、`dark_star_legal_uploads`。
- 上述五張法律資料表盤點列均為 0 筆；RLS 已啟用，但查到沒有對應的 `pg_policies` 政策。預設應視為沒有一般用戶存取權，不能為了方便而關閉 RLS。
- 另有 `legal_cases`、`legal_citations`、`case_analysis` 等法律研究表，盤點列數亦為 0。
- 已有 Edge Functions：`legal-research`（version 29，`verify_jwt=false`）、`dark-star-legal-ingest`（version 30，`verify_jwt=true`）。
- `legal-research` 目前只支援官方法規、憲法法庭解釋、裁判查詢的即時抓取；不是完整案件分析引擎，也未將結果存入法律知識庫。
- `dark-star-legal-ingest` 使用 service-role key 寫入資料表；目前可見程式碼未見明確驗證登入者身分、資料擁有權或管理者權限。必須先完成安全審查，不能直接當成正式多用戶上傳 API。
- 已有 `technical-dark-star-voice-session` 和 `technical-dark-star-voice-sdk-relay`。Relay 的 system instruction 是暗星角色，且 relay 本身 `verify_jwt=false`、由 WebSocket 自行驗證登入 token。不得直接把它改成律師角色，以免破壞暗星；AI 律師應使用獨立 relay/專用 system instruction，先在分支測試。
- 目前沒有 Supabase development branch；不建立付費分支。

## 3. 產品定義

AI 律師是一個案件工作系統，而非只回答法律問題的聊天視窗。主要流程：

1. 客戶建立案件並選擇司法管轄區（第一期：臺灣）。
2. 數字人律師進行即時語音訪談；能追問、澄清、允許打斷，並把語音轉成可編輯的案件紀錄。
3. 形成案件時間軸、人物/機關關係、爭點、主張、證據目錄、待補事實與程序期限。
4. 以官方法源為主檢索法規版本、施行日期、裁判、憲法法庭判決/解釋及官方解釋資料。
5. 同時建立我方論證、對方可能抗辯、法院可能疑問、反證與不利先例。
6. 進行程序、證據、時效、管轄、舉證責任及訴訟風險檢查。
7. 產出法律意見、存證信函草稿、起訴/答辯/準備書狀草稿、契約及談判方案；正式送件前由合格律師或使用者依法確認。
8. 每項法律結論連結來源、版本、條號/段落、擷取日期及查證狀態。

## 4. 12 個法律推理引擎

1. 法源檢索與版本比對
2. 裁判檢索與先例脈絡
3. 案情訪談與事實拆解
4. 證據真實性、關聯性與證明力分析
5. 法律要件涵攝
6. 我方主張生成
7. 對造抗辯與反方攻擊
8. 法院視角與爭點預測
9. 程序、時效、管轄與風險
10. 談判與和解策略
11. 法律文件起草與引用校驗
12. 綜合策略、缺口清單與覆核報告

每個引擎必須輸出結構化結果：`claims`、`facts`、`sources`、`counterarguments`、`uncertainties`、`missing_evidence`、`review_required`。不得把模型推測寫成已證實事實。

## 5. 六輪攻防閉環

1. 我方主張：提出法律依據、要件與證據連結。
2. 對方攻擊：找出事實矛盾、法律反例、證據缺口及程序抗辯。
3. 法院視角：檢查爭點是否足以支持請求、法院可能要求補正之處。
4. 證據覆核：逐項標示支持、反對、無法判斷及待查證。
5. 策略修正：修正請求、補強證據、調整談判或程序方案。
6. 最終報告：列出可採主張、不利因素、待辦清單及引用來源。

## 6. 建議資料模型（先新增，不改既有表）

在現有法律資料表安全審查完成後，新增獨立命名空間或前綴的案件資料表：
- `lawyer_cases`：案件主檔、owner_id、司法管轄區、狀態。
- `lawyer_case_members`：案件成員與角色。
- `lawyer_case_facts`：事實陳述、來源人、發生日期、驗證狀態。
- `lawyer_timeline_events`：事件時間軸。
- `lawyer_parties`：當事人、代理人、機關及關係。
- `lawyer_evidence_items`：證據 metadata、檔案路徑、hash、來源、取得日期、保管鏈。
- `lawyer_issues`：法律爭點、要件及待證事實。
- `lawyer_arguments`：主張、反方抗辯、回應與證據連結。
- `lawyer_documents`：文件版本、草稿狀態、引用清單。
- `lawyer_interview_sessions` / `lawyer_interview_turns`：訪談紀錄與同意狀態。
- `lawyer_analysis_runs`：模型/提示版本、引擎、來源清單、輸出 hash、覆核狀態。
- `lawyer_source_snapshots`：法規/裁判來源快照、版本、生效日期、URL、擷取時間、hash。

每張含案件資料的表都要有 owner/case scope；RLS 必須限制案件成員，只能存取自己有權限的案件。Storage 使用 private bucket，下載採短效簽名 URL；不得讓案件附件公開。

## 7. API 邊界（提案，尚未部署）

- `lawyer-case-api`：案件 CRUD、成員與權限。
- `lawyer-interview`：訪談流程、語音文字轉錄、案件事實抽取。
- `lawyer-research`：官方法規/判決檢索、來源快照、版本比對。
- `lawyer-reasoning`：12 引擎與六輪攻防。
- `lawyer-document`：文件草稿與引用檢查。
- `lawyer-live-relay`：獨立 WebSocket 即時語音，必須驗證 Supabase 使用者 JWT、案件權限及語音同意；不可沿用暗星 system instruction。
- 所有函式預設 `verify_jwt=true`；如需 WebSocket 自行驗證，必須在握手中驗證 JWT，並再次檢查案件權限。不得以 `verify_jwt=false` 取代授權。

## 8. 真人數字人與即時語音

- 第一階段先完成語音對談、即時轉錄、打斷、播放狀態與口型/表情同步介面。
- 真正 3D 真人數字人需要可合法使用的 VRM/GLB/GLTF 模型、blendshape/viseme、眨眼/視線/頭部動作，以及 WebGL/Three.js 或等效免費方案。
- 現有 `digital-human-real` 是 2D 圖像/影格與 viseme 資產，不可包裝成 3D。
- iPhone Safari 必須實機測試麥克風權限、音訊播放解鎖、WebSocket、背景切換、熱量/記憶體與網路中斷。
- 語音服務與模型供應商的免費額度/費用政策未核實前，不得啟用或發出模型請求；不得把「有 API key」等同「零成本」。

## 9. 法律資料來源與可信度

第一期優先來源：
- 全國法規資料庫：https://law.moj.gov.tw/
- 司法院裁判書查詢：https://judgment.judicial.gov.tw/
- 司法院憲法法庭：https://cons.judicial.gov.tw/
- 司法院法學資料檢索：https://lawsearch.judicial.gov.tw/
- 政府資料開放平台：https://data.gov.tw/

每筆資料至少記錄來源機關、官方 URL、文件識別碼、裁判法院/案號/日期、法規版本、生效/失效日期、擷取時間、原始內容 hash、授權/使用限制及匯入批次。下載/API/批次使用政策必須先確認；不能宣稱已取得「全部官方資料」。

新聞及公開社群輿情只用於公共討論脈絡、政策趨勢與談判風險參考；必須揭露資料覆蓋範圍、時間窗與代表性限制，不能當作法律證據，也不能用案件機密做輿情搜尋。

## 10. 主要驗收門檻

- 多用戶案件隔離：使用者 A 無法讀取/更新/下載使用者 B 的案件與附件。
- 法律引用：每個條文/裁判可回到官方原始來源；版本及日期正確；無來源時明確標示「未查證」。
- 事實辨識：客戶陳述、文件記載、AI 推論三者分開。
- 攻防：至少提供一項最強反方論點及其證據/法源依據。
- 文件：所有引文可點回來源；未知事實以待填欄位呈現，不得自行補造。
- 即時語音：雙向音訊、可打斷、轉錄、錯誤恢復、權限拒絕提示。
- 數字人：口型由實際音訊/viseme 驅動，不以隨機 CSS 動畫冒充同步；眨眼、視線、表情可控。
- iPhone Safari 與桌面瀏覽器測試分開記錄。
- 零支出檢查：無付費服務啟用、無付費 API 呼叫、無超額計費風險未披露。

## 11. 目前狀態

- [x] 第一基地 GitHub / Supabase 只讀盤點
- [x] 獨立 GitHub 施工分支建立
- [x] 法律資料表、現有函式、數字人素材初步盤點
- [ ] 法律資料匯入 API 的授權與權限安全修正
- [ ] 新案件資料表與 RLS 設計審查
- [ ] 律師專用即時語音 relay
- [ ] 案件訪談、12 引擎與六輪攻防
- [ ] 文件產生與引用校驗
- [ ] 真人 3D 模型與 iPhone Safari 實測
- [ ] PR 驗收、合併與正式部署

本文件是施工基線，不代表尚未完成的功能已經實作或測試通過。
