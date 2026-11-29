# 天衡 AI × 審計部 AI 雙盲模擬模組

第一基地隔離實作。本模組不呼叫付費 API，也不寫入正式資料庫。

## 資料倉庫

公開資料實際下載後存放於倉庫根目錄：

- `data/national-audit/raw`：官方原始檔（唯讀，不可改寫）
- `data/national-audit/parsed`：解析結果
- `data/national-audit/manifest.json`：目錄與 SHA-256
- `data/national-audit/reports`：雙盲比對報告 JSON／PDF

## 執行一次完整流程

```bash
node modules/tianheng-blind-sim/tools/run-pipeline.mjs
```

會匯入已下載的官方資料、執行天衡規則引擎、匯入標示為「測試模型」的對照夾具、交叉比對、產生 17 章繁中 PDF，並用 `pdftotext`／`pdftoppm` 檢查。

PDF 產生：`tools/pdf_report.py`（HTML + Chrome 列印，使用系統 Noto Sans CJK TC 字型）。

## 測試

```bash
cd modules/tianheng-blind-sim && npm test
```

## 頁面整合

功能追加在 `ai-tax-jarvis-command.html` 既有內容之後（`#th-blind-sim`）。既有 1–296 行不得修改。

## 遷移檔

`supabase/migrations/20261129090000_tianheng_blind_sim_v1.sql` 只是檔案，禁止套用到正式環境。大檔不得寫入 Postgres。

## 治理

異常不得寫成違法；沒有人工基準時，漏查率與誤判率必須標示 BLOCKED。審計部 AI 真實結果目前沒有公開管道，對照側僅能使用「測試模型」。
