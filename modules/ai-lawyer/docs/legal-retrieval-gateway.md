# 暗星法律檢索安全閘道

狀態：PR 分支原型；未部署、未啟用、未連接官方資料 API。

## 本次新增
- `supabase/functions/_shared/legal-retrieval-contract.mjs`：Edge Function 內共用的純函式結構化請求契約。
- `modules/ai-lawyer/backend/legal-retrieval-contract.mjs`：前端／Node 測試入口，重新匯出同一份共用契約，避免兩份驗證規則漂移。
- `modules/ai-lawyer/tests/legal-retrieval-contract.test.mjs`：Node test cases。
- `supabase/functions/dark-star-legal-research/index.ts`：獨立 Edge Function 原型，從 `supabase/functions/_shared` 載入共用驗證模組。
- 不修改既有 `legal-research`、`dark-star-legal-ingest` 或一般暗星語音服務。

## 安全閘門
1. 只接受 POST；OPTIONS 僅供允許來源的 CORS 預檢。
2. 只允許第一基地 Pages Origin：`https://m9wmtcb782-arch.github.io`。無 Origin 的 server-to-server 呼叫仍需有效 JWT。
3. 在讀取 request body 前，使用 Supabase Auth `/auth/v1/user` 驗證 Bearer access token。
4. 使用 `SUPABASE_URL` 與 `SUPABASE_ANON_KEY`；不讀取、不使用 service-role key。
5. 請求上限 8 KiB；拒絕未知欄位、非台灣法域、未允許領域、任意自然語言、非白名單法規名稱及不合格式的案號。
6. 只允許白名單法律檢索詞；不接受姓名、身分證號、電話、Email、案情、transcript、context、文件或附件欄位。
7. 不寫入資料庫、不寫 log、不發出任何外部官方網站查詢。
8. 目前回傳 HTTP 501 `OFFICIAL_SOURCE_ADAPTER_NOT_CONFIGURED`，並提供官方入口連結；不得把它宣稱為已完成法源檢索。

## 請求格式

```json
{
  "jurisdiction": "TW",
  "domain": "civil",
  "source_kind": "statute",
  "law_name": "民法",
  "article_number": 184
}
```

或：

```json
{
  "jurisdiction": "TW",
  "domain": "judgment_research",
  "source_kind": "judgment",
  "case_number": "112年度台上字第1234號"
}
```

`search_terms` 僅接受 `legal-retrieval-contract.mjs` 中的 exact-match allowlist，不接受使用者原始問題或案情摘要。

## 部署前必要條件
- Supabase Edge Function 必須使用預設 JWT 驗證（不可使用 `--no-verify-jwt`）；即使如此，函式仍會向 Supabase Auth 再驗一次使用者 access token。
- 部署環境必須已有 `SUPABASE_URL`、`SUPABASE_ANON_KEY`。若沒有，回傳 503 並停止；不新增任何 Secrets。
- 先確認 GitHub Pages 實際 Origin 與正式部署網址，再調整 CORS allowlist。
- 先跑 Node 測試及 Deno Edge Function type-check；目前執行結果 NOT VERIFIED。
- 完成 code review、auth integration test、CORS test、PII rejection test、timeout/error test 後才可考慮部署。
- 不得因為本原型已存在就把既有 `legal-research` 改成 JWT false/true；也不得直接把舊函式設為公開 proxy。

## 官方來源現況
- 法規入口：https://law.moj.gov.tw/
- 司法院裁判書入口：https://judgment.judicial.gov.tw/
- 司法院裁判書 API 需申請平台帳密、取得六小時 token，且依官方規格每日 00:00–06:00 提供服務；裁判資料可異動或撤下。正式接入前必須實作更新覆蓋與撤下刪除流程。
- 法務部 API Swagger URL 雖已定位，但目前無法由本次工具讀取完整規格；欄位、認證、配額、限制均 NOT VERIFIED。
- 本原型不呼叫 Gemini、Groq 或其他模型，也沒有任何付費服務。

## 尚未完成
- 官方法規 API adapter：NOT IMPLEMENTED。
- 司法院裁判 API adapter / 帳號：NOT VERIFIED。
- 使用者前端登入狀態接線：NOT IMPLEMENTED。
- rate limit（需確認現有免費基礎設施能力）：NOT IMPLEMENTED。
- 測試執行、iPhone Safari、實際 JWT／CORS 整合：NOT VERIFIED。
