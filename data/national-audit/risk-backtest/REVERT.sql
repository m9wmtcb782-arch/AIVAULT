-- 天衡 風險評估與回測：還原（刪除本批所有 RISK-* 資料集列；不影響其他資料集）
delete from public.tax_audit_datasets where metadata->>'dataset_id' like 'RISK-%';
-- 前端還原：git revert 本 PR 的合併 commit
