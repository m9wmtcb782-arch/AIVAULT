# 第一階段：實測與修正清單（2026-11-29，台北時間）

狀態：**已完成**＝程式已修好並有測試；**已驗證**＝本次實際跑過、結果如實；**待驗證**＝需要實機或使用者；**未實作**＝還沒做。

## Grok NCL

| # | 項目 | 實測結果 | 狀態 |
|---|---|---|---|
| N1 | Python 測試（box 上 `/workspace/grok-ncl`） | 186 passed（25.35 秒）。`docs/STATUS.md` 仍寫 177，文件數字過時 | 已驗證（文件待更新） |
| N2 | 手機套件 JS 測試 `core.test.mjs` | 18/18 通過；先前回報的「11 項」數字不對，實際是 18 項。repo 版 `grok-ncl-v7-device` 跑同一組也 18/18 | 已驗證 |
| N3 | iPhone 套件 zip 與 repo 版不同步 | zip 版 `app.js` 少了 Service Worker `scope:'./'`；兩邊各自的 assets.json SHA 都吻合，但 kit 指紋不同（5a4c… vs e223…） | 待修（重新打包 zip） |
| N4 | 首次真瀏覽器執行 | Chrome headless（SwiftShader）：安全來源、離線快取安裝、8 個檔案 SHA 全部吻合；第 3 步正確拒絕軟體 GPU。WebKit（Linux Playwright）沒有 WebGPU，正確拒絕。**仍沒有 iPhone／Safari 實機數據** | 已驗證（頁面流程）／待驗證（實機） |
| N5 | NCL 原始碼沒有版本控制 | box 上的 `grok-ncl` 不是 git repo，只有 zip 備份 | 未處理（需決定放哪個 repo） |
| N6 | 三態防遺忘 | NCL v7 已有 frozen／plastic／elastic overlay（Python）。本次共用權重模組實測：疊加層 7.87 MB，約主權重 8.39 MB 的 94%，所以「幾乎不佔空間」不成立 | 已驗證（如實標示） |
| N7 | 共用三態權重模型 | 新模組 `modules/adaptive-weights`（本 PR） | 已完成（原型），未接進 NCL v7 WGSL 引擎 |

## 天衡

| # | 項目 | 實測結果 | 狀態 |
|---|---|---|---|
| T1 | `repository.test.mjs` 在全新 checkout 失敗（52/53） | git 不保存唯讀權限，W_OK 斷言必失敗。改為 SHA-256＋git 追蹤／未修改檢查 | 已完成（分支 `fix/tianheng-test-env-and-year-boundary`，54/54） |
| T2 | 年度完整性用 UTC 年份 | 台北 2027-01-01 03:00 會把 116 年判成「未來」、115 年判成「當年」。改為台北時間 | 已完成（同上分支，新增測試） |
| T3 | 漏查率 | 63 筆天衡發現對 84 筆官方審核意見：0 筆比對鍵對上，漏查率等於結構性 100%，不能當成能力指標 | 已驗證（需重新設計比對方式，未實作） |
| T4 | 規則權重是寫死常數 | `ASSUMPTIONS` 門檻與危險指數 0.65／0.35 都固定 | 新的可學權重模型已完成（本 PR），尚未接進引擎與網頁 |
| T5 | 用 84 筆官方意見訓練 | 0 筆對上且沒有負例 | **BLOCKED：標籤不足**（不造假） |
| T6 | 衡鑑 WebLLM 原型（`feat/ai-tax-rule-anomaly-v1`） | 該分支與 main 沒有共同歷史（3,135 個檔），無法正常開 PR；需從 CDN／Hugging Face 下載約 0.8–1.1 GB 權重，不符合「手機不下載大型權重」；沒有測試 | 未接線（不建議照現狀合併） |
| T7 | `yearCompleteness` 沒給下載時間時用「現在時間」 | 結果會隨執行日期改變 | 未修（低風險，現有呼叫都有傳下載時間） |
| T8 | 推理引擎 | `model_status: BLOCKED`（沒有本地大型模型推理）與實際一致 | 已驗證 |
