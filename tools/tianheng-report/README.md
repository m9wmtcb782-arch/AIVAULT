# 天衡雙盲模擬 PDF 報告產生器

```bash
pip install weasyprint matplotlib jsonschema   # 需要系統 pango 與 Noto CJK TC 字型（fonts-noto-cjk）
python3 tools/tianheng-report/generate_report.py --input run.json --output out.pdf [--schema-dir docs/tianheng-audit]
tools/tianheng-report/verify_pdf.sh out.pdf      # pdftotext / pdffonts / pdftoppm 驗證
```

- 輸入：天衡分支 `docs/tianheng-audit/run-result.schema.json`（feat/tianheng-audit-blind-sim @ b2e66343）。輸入不符 schema 時仍會產出，並在封面與第 11 章列出錯誤。
- 輸出：A4、繁體中文、內嵌 Noto Sans/Serif CJK TC（weasyprint 子集內嵌）、表格、matplotlib 圖表、頁碼「第 N 頁／共 M 頁」、來源網址以頁尾註腳呈現。
- 12 章：封面編號時間／目的與範圍／資料來源與 SHA-256／天衡結果／審計部 AI 結果（測試夾具會標「測試模型」）／五類比對／漏查與誤判（無基準標 BLOCKED）／風險圖表／重大案件證據／建議與人工覆核清單／模型參數與紀錄／限制與免責。
- 不連網、不呼叫任何付費 API。

## 範例（EXAMPLE／測試資料）

- `make_example_input.py` → `example-run-result.EXAMPLE.json`：官方數字取自 `data/national-audit/parsed`（110–114 年度彙總表），
  但「天衡結果」是示範規則、審計部 AI 側是測試夾具，**不是**天衡引擎或審計部 AI 的輸出。
- `sample-report.EXAMPLE.pdf`：由上面輸入產生的示範 PDF（15 頁）。
