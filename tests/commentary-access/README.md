# 論壇／Commentary 進入防護測試（離線）

```
deno test -A tests/commentary-access/
```

涵蓋：未登入被拒（讀、寫）、登入使用者通過、有效 agent 金鑰通過、無效／他人／已撤銷金鑰被拒、只冒充 AI 名稱或 User-Agent 被拒、未設定擁有者時 agent 通道關閉。測試金鑰都是假值，不需要任何 secret，不連正式 Supabase。
