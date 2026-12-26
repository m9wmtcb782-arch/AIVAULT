---
name: base1-github-patrol
description: 唯讀查看 Base 1 儲存庫 m9wmtcb782-arch/AIVAULT 的公開狀態
metadata:
  requiresEnv: []
  permissions: [github-read]
  risk: safe_read
  tool: github_read_base1
  cliFlag: --enable-github-read
---

# Base 1 GitHub 唯讀巡查

工具：github_read_base1。預設關閉，只有啟動時加上 --enable-github-read 才可使用。

## 範圍
1. 只允許儲存庫 m9wmtcb782-arch/AIVAULT。
2. Base 2 NL13741619-commits/homework-helper 與任何其他儲存庫一律拒絕，代碼 REPO_FORBIDDEN。

## 允許的唯讀動作
- list_open_prs：列出開啟中的 Pull Request。
- list_open_issues：列出開啟中的 Issue。
- get_repo_summary：讀取儲存庫摘要。

其他動作一律拒絕，代碼 ACTION_NOT_ALLOWED。不寫入、不留言、不合併。費用為 $0。
