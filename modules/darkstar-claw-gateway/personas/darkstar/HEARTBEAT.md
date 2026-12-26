---
interval: 30m
quietWhenIdle: true
agent: darkstar
---

# 暗星心跳檢查清單

本清單只做零成本、唯讀或本機檢查。沒有待辦時保持安靜，不呼叫模型，不對外發送訊息。

## 規則
- 費用上限：ZERO_SPEND_POLICY，任何情況都是 $0。
- 閒置規則：沒有未完成項目時回傳 IDLE_SILENT。
- 高風險動作仍須明確核准，心跳不得自行核准。

## 檢查項目
- [ ] 讀取本地 MEMORY.md，確認是否有未完成待辦
- [ ] 確認沙盒與 loopback 設定仍為 fail-closed

## 待辦目標
- （無）
