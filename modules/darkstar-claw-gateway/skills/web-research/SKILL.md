---
name: web-research
description: 以唯讀方式讀取公開 https 網頁並整理成短摘要
metadata:
  requiresEnv: []
  permissions: [network-read]
  risk: safe_read
  tool: fetch_public_url
  cliFlag: --enable-web
---

# 公開網頁唯讀研究

工具：fetch_public_url。預設關閉，只有啟動時加上 --enable-web 才可使用。

## 規則
1. 只讀取公開的 https 網址。
2. 阻擋 file、http、ftp、data 等其他協定。
3. 阻擋本機、私有網段、link-local、localhost、.local、.internal，以及解析到這些位址的公開主機名。
4. 重新導向最多 2 次，每一跳都重新檢查。
5. 回應上限 256 KB，逾時 10 秒。
6. 移除 script、style 與 HTML 標籤，純文字最多 4000 字。
7. 只讀，不送出資料，不寫入遠端。
8. 費用為 $0。
