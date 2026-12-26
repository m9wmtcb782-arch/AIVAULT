---
name: daily-briefing
description: 產生暗星每日簡報與自我健檢，不洩漏密碼、權杖或本機路徑
metadata:
  requiresEnv: []
  permissions: [safe-read]
  risk: low
  tools: []
  cliFlag: ""
---

# 暗星每日簡報與自我健檢

## 用途
- 彙整工作階段、成長與經驗、排程任務、待審草稿，以及郵件與通道就緒度。
- 透過本機 Gateway 的 GET /api/briefing 讀取。
- format=json 或不帶 format 時回傳 JSON。
- format=md 時回傳繁體中文 Markdown。
- 其他 format 會回傳 400 INVALID_FORMAT。

## 安全
- 若 Gateway 已設定權杖，請求必須帶正確的 Bearer Token。
- 簡報只能出現密碼狀態，例如 set (len=N) 或 missing，不得出現密碼、Bearer Token 或 API key。
- 不得把 dataDir 或任何本機絕對路徑寫進 JSON 或 Markdown。
- 這項技能只讀取簡報，不寄信、不推送。

## 對外送出
- 若要把簡報做成電子郵件草稿，只建立草稿。
- 真正寄出電子郵件，或推送到 LINE、Telegram，必須先取得開創者核准。
