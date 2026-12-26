---
name: compute-pool-health-check
description: 唯讀檢查算力池節點健康狀態
metadata:
  requiresEnv: []
  permissions: [local-read]
  risk: safe_read
  livenessContract: ONLINE_VERIFIED
---

# 算力池健康檢查（唯讀）

用途：只讀取節點狀態，判斷哪些節點可以參與免費算力。

## 判定
1. 只有 liveness 等於 ONLINE_VERIFIED 的節點視為可用。
2. 過期、未知或未驗證的節點一律略過。
3. 沒有可用節點時回報不可用，不改用付費服務。

## 限制
- 零寫入、零刪除。
- 不修改節點資料。
- 費用為 $0。
