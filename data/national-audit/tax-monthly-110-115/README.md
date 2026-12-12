# 財政部 i2401 全國稅收逐月逐筆（110/01–115/11）

- 資料集識別碼：MOF-I2401-ACCT-MONTHLY-110-115
- 官方來源：財政部統計資料庫 i2401《整體實徵淨額－按稅目別分（會計年度別，按月）》
  - CSV：https://web02.mof.gov.tw/njswww/webMain.aspx?sys=220&ym=11001&ymt=11512&kind=21&type=3&funid=i2401&cycle=1&outmode=12&compmode=00&outkind=3&fldlst=111111111111111111111111111111111111111111111111111111&utf=1
  - 網頁版（交叉核對用）：同參數 type=1&outmode=0
- 原始檔：raw/i2401_11001_11512.csv（28,536 bytes，SHA-256 8887569fd4cf83a2d1a27bb538b123c02df6eacd25aa319d0eca66ed5f79e437）
- 網頁版：raw/i2401_11001_11512.html（SHA-256 e733fa3aad1157707ac0b1c1332fd41f791a126c43b8b26a63f3a74bf3c41fd6，官方產生時間 115/12/12 23:49:21，單位：千元）
- 下載時間：2026-12-12 23:48–23:49（台北）
- 範圍：71 個月 × 54 欄 = 3,834 格，逐格一列（含總計、小計、細項、「－」），115 年 12 月官方尚未公布。
- 解析：scripts/national-audit/parse_i2401_110_115.py（無法解析即失敗，不靜默略過；「－」保留 NULL 不補 0）。
- 後端：public.tax_audit_datasets，id 為（資料集, 年, 月, 稅目）決定性 UUID，ON CONFLICT (id) DO NOTHING。
- 匯入紀錄：import-log.json。
- 異常報告：anomaly-report-top10.md（11 個重點稅目），focus-11-completeness.md。全部為待查核線索，非違法或舞弊判定。
