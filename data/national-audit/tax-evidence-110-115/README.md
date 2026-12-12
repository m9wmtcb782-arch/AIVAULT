# 天衡｜稅收待查核線索官方佐證（110/01–115/11）

- raw/news：財政部統計處每月「全國賦稅收入初步統計」新聞稿 PDF 共 71 份（110/01–115/11，每月一份），檔名、URL、SHA-256 見 evidence.json files。
- evidence.json news：逐稅目逐句抽出原文 1,142 句（只抽原文，不改寫），含頁碼、列號、金額（億元，初步數）、增減、原因句與標籤。
- 後端：public.tax_audit_datasets，dataset_id = MOF-NEWS-TAX-MONTHLY-110-115（1,142 列，data_quality=validated）。寫入後由後端重讀，與原始解析 md5 一致（0 不符）。
- 第二份官方資料比對：606 句當月金額與 i2401 比對，569 句一致（±1 億元），37 句不同（多為 12 月：i2401 為會計年度數含整理期，新聞稿為初步數），標於 second_copy_check。
- 公開統計資料庫（web02.mof.gov.tw njswww）沒有「毛額／退稅」分項表（已掃描 i21xx–i27xx，只有 i2401/i2403/i2404/i2423/i2424/i2425/i2451 等）。
- 查核引擎：modules/tianheng-blind-sim/src/tax-lead-verify.mjs；產生報告：node scripts/national-audit/verify_tax_leads.mjs。
- 判定只依佐證文字或數字；無佐證一律「仍待查」並列出缺少的官方文件與持有機關。
- raw/twse：臺灣證券交易所 FMTQIK 每日市場成交資訊，2020/01–2026/11 共 83 個月（含 109 年作為 110 年的去年同月基期），逐日加總成交金額。後端 dataset TWSE-FMTQIK-MONTHLY-TURNOVER（83 列，重讀 md5 一致，0 不符）。第二份資料比對：69 個月上市平均日成交值占財政部新聞稿「上市上櫃平均每日成交值」0.6–0.97 之間（一致），14 個月新聞稿無該數字。
