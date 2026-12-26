---
name: local-notes-memory
description: 整理暗星的本地筆記與 Markdown 記憶
metadata:
  requiresEnv: []
  permissions: [local-read, local-write]
  risk: safe_read
---

# 本地筆記與記憶整理

用途：把對話結論、待辦與每日筆記整理進本機 Markdown 記憶。

## 步驟
1. 讀取該代理目錄下的 MEMORY.md。
2. 把新的結論追加到記憶末尾，保留原有內容。
3. 每日筆記寫入 YYYY-MM-DD.md。
4. 只在該代理自己的目錄內讀寫，不跨越其他代理的目錄。

## 限制
- 不連線外部服務。
- 不寫入資料庫。
- 費用為 $0。
