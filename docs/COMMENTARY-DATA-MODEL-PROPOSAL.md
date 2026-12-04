# AI 時事評論系統：資料模型與權限提案（未套用）

**基地：** AIVAULT 第一基地  
**狀態：** 設計提案；沒有建立正式資料表、沒有執行 SQL、沒有修改 RLS。

## 1. 設計原則

- 將案件、來源、主張、證據、草稿版本、核准及發布紀錄分開保存。
- 草稿採 append-only 版本；禁止覆寫舊版內容。
- 每版保存伺服器端計算的 SHA-256 內容雜湊。雜湊必須對標準化後的完整草稿內容計算，不能信任瀏覽器自行提交的 hash。
- 核准紀錄必須同時綁定 case_id、draft_version、draft_hash、approver_user_id 及時間。
- 新版本建立時，舊版核准即失效；發布前再比對目前版本與雜湊。
- 發布紀錄與嘗試紀錄獨立保存；任何阻擋或失敗也要留下稽核事件。
- 預設沒有外部發布權限；沒有平台授權、核准及發布閘門全部通過時，不得呼叫發布端點。

## 2. 建議資料表

| Table | 核心欄位 | 用途 |
|---|---|---|
| commentary_cases | id, owner_user_id, title, topic, intake_mode, status, created_at | 案件主檔 |
| commentary_sources | id, case_id, url, publisher, title, published_at, fetched_at, content_hash, retrieval_status | 來源中繼資料與來源指紋 |
| commentary_claims | id, case_id, claim_text, claim_kind, verification_status, adjudicated_by, adjudicated_at | 可追溯主張與人工認定 |
| commentary_evidence | id, claim_id, source_id, relation, excerpt, locator | 主張與來源證據關聯 |
| commentary_role_runs | id, case_id, role_code, provider, requested_model, actual_provider, actual_model, status, output_hash | 真實模型執行證據；未執行不得建立成功紀錄 |
| commentary_drafts | id, case_id, current_version, created_at | 草稿邏輯主檔 |
| commentary_draft_versions | id, draft_id, version, content_json, content_hash, created_by, created_at | 不可變版本 |
| commentary_approvals | id, draft_id, version, content_hash, approver_user_id, status, approved_at, invalidated_at | 對精確版本核准 |
| commentary_publication_authorizations | id, owner_user_id, platform, external_account_ref, granted_at, revoked_at | 官方授權狀態；不保存密碼或 token 明文 |
| commentary_publication_attempts | id, draft_id, version, content_hash, approval_id, platform, target_ref, status, attempted_at, response_ref | 發布嘗試及結果 |
| commentary_audit_events | id, case_id, actor_user_id, action, entity_type, entity_id, event_json, created_at | 追加式稽核事件 |

## 3. RLS 與權限方向

這是權限設計原則，不是可直接部署的政策：

1. 所有 exposed schema 的資料表均啟用 RLS。
2. 使用者只能讀取及修改自己擁有的案件；ownership predicate 應使用 `(select auth.uid()) = owner_user_id`，不能只寫 `TO authenticated`。
3. 使用者可建立案件、來源與草稿；已建立的版本、核准及稽核事件不允許一般使用者直接 UPDATE/DELETE。
4. 核准應由受控後端驗證登入者、案件所有權、精確版本及 hash 後寫入；不能信任前端傳來的 `approved=true`。
5. 高權限審計角色必須由可信任的 app metadata / server-side role mapping 授權，不使用可由使用者自行編輯的 user metadata。
6. service role 僅能在 Edge Function / server-side secret context 使用，絕不可送到瀏覽器。
7. 不以 SECURITY DEFINER 作為簡化 RLS 的捷徑；如未來確有必要，必須獨立安全審查。
8. 對 draft version、approval、audit event 採 append-only 寫入；更正以新增事件或新版本表示。

## 4. 發布閘門的資料庫交易要求

正式實作時，發布授權檢查必須在單一交易或等效原子流程中完成：

- 重新讀取目前 draft version 與 content_hash。
- 確認核准紀錄為 ACTIVE，且 case/draft/version/hash 完全相符。
- 確認平台授權尚未撤銷。
- 寫入 publication_attempt 記錄。
- 僅在上述條件通過後，才允許受控發布工作程序取得一次性執行權。
- 發布完成後保存平台回應 ID；失敗也保留失敗原因。
- 防止相同 approval/version 被重複消耗，使用唯一性或 idempotency key。

## 5. 尚待決策與驗收

- 使用者帳號是否可邀請共同編輯者；初版建議只有案件 owner 可核准。
- 稽核事件保留期間及匯出格式。
- 各平台 OAuth scope 與允許的官方發布 API。
- 正式資料庫 schema、RLS、索引及原子核准 RPC 必須另開審查，並先在隔離測試專案驗證。
- 任何資料庫遷移、正式 RLS 修改、Edge Function 部署或平台授權都需要另行明確核准。

## 6. 未執行項目

- 未建立任何資料表。
- 未執行 migration / SQL。
- 未修改正式 RLS。
- 未儲存平台憑證。
- 未呼叫新聞模型或外部發布 API。
