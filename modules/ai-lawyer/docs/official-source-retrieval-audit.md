# 暗星法律資料檢索：官方來源與安全盤點

盤點日期：2026-12-31（Asia/Taipei）
範圍：第一基地 AIVAULT；PR #548 分支
狀態：唯讀盤點完成；本文件不代表官方來源 API 已完成連線測試。

## 1. 已確認的第一基地現況

### Supabase 專案
- Project ref：`clcddygkaaqqtsbswgdf`
- 專案狀態：`ACTIVE_HEALTHY`
- PostgreSQL：17.6.1.155
- 未執行任何資料庫寫入、DDL、RLS 變更或 Edge Function 部署。

### 已部署法律 Edge Functions
| Function | 狀態 | 版本 | JWT |
|---|---:|---:|---:|
| `legal-research` | ACTIVE | 33 | `verify_jwt=false` |
| `dark-star-legal-ingest` | ACTIVE | 34 | `verify_jwt=true` |

`dark-star-legal-ingest` 接受使用者提供的文本，寫入 `dark_star_legal_sources`、切分後寫入 `dark_star_legal_sections`，並更新匯入狀態。它是文本匯入流程，不是官方裁判檢索 API。

`legal-research` 目前支援 `law`、`interpretation`、`case` 三種查詢類型，並向法務部全國法規資料庫、司法院憲法法庭及司法院裁判書系統發出 HTTP 請求。現行程式以 HTML 去標籤方式抽取文字，並非完整的官方資料同步、結構化檢索或版本管理引擎。

## 2. 已確認的法律資料表

目前存在且 RLS 已啟用：
- `dark_star_legal_sources`
- `dark_star_legal_sections`
- `dark_star_legal_citations`
- `dark_star_legal_uploads`
- `dark_star_legal_ingestion_runs`
- `legal_cases`
- `legal_citations`

盤點當下資料筆數：
| Table | Rows |
|---|---:|
| `dark_star_legal_sources` | 11 |
| `dark_star_legal_sections` | 143 |
| `dark_star_legal_citations` | 0 |
| `dark_star_legal_uploads` | 0 |
| `legal_cases` | 0 |
| `legal_citations` | 0 |

查詢 `pg_policies` 時，上述七張表未回傳任何 public schema policy。RLS 已啟用但沒有政策時，不能假設一般 `anon` 或 `authenticated` 用戶可以直接讀取；也不得以關閉 RLS 作為修復方式。後續如需前端存取，必須先設計最小權限、明確的使用者／資料擁有權政策，或由驗證過的 Edge Function 執行受控查詢。

資料列的 jurisdiction、來源類型、有效日期及權利註記尚未完成逐筆驗證。現有 metadata 出現不同法域標籤；不得因資料已在庫內就推定其為台灣現行法或官方裁判。

## 3. 官方來源與限制

### 法規
- 全國法規資料庫：https://law.moj.gov.tw/
- 官方 API 文件入口：https://law.moj.gov.tw/api/swagger/docs/v1
- 法務部資料開放相關說明指出，全國法規資料庫提供法規資料 API；公開法規資料適用政府資料開放授權條款時，使用仍須遵守標示來源等條件。

### 裁判
- 司法院裁判書系統：https://judgment.judicial.gov.tw/
- 系統說明：https://judgment.judicial.gov.tw/readme.aspx
- 司法院裁判書開放 API 規格：https://opendata.judicial.gov.tw/api/Newses/39/file
- API 規格說明：須以司法院資料開放平台帳密驗證取得 token；token 有效時間為六小時；服務時間為每日 00:00–06:00。裁判資料可能異動或移除，使用端須遵守異動規則並處理撤下資料。

### 憲法法庭
- 官方入口：https://cons.judicial.gov.tw/
- 現有函式使用憲法法庭網站的公開頁面 URL。尚未確認存在可供本專案無限制使用的匿名完整 API。

## 4. 必須先修正的安全問題

1. `legal-research` 現為 `verify_jwt=false`。在完成風險評估前，不應讓它成為承載個案事實或個資的公開代理入口。
2. 現行函式會將整段 `query` 傳入外部官方網站查詢 URL。使用者若輸入當事人姓名、身分資料、未公開案情或其他機密，可能被送往第三方網站。前端提醒不足以構成安全控制。
3. 新流程應將「法律議題／法條／裁判案號」與「使用者個案事實」分離。預設只允許傳送必要的去識別化法律檢索詞；不得把整段對話、語音逐字稿或附件送往公開資料來源。
4. 正式檢索服務應要求 AIVAULT 使用者身分驗證、限制請求大小與頻率、驗證 `kind`／法域／查詢欄位，並避免記錄原始敏感查詢。
5. 不得將 service-role key 放入前端；不得關閉 RLS；不得修改一般暗星即時語音／記憶 Edge Function。
6. 法規引用必須帶來源網址、法規名稱、條號、版本／修正日期、有效日期及查詢時間。裁判引用必須帶法院、案號、日期、原始官方網址與資料可用狀態。無法驗證時要明確標示 NOT VERIFIED。

## 5. 建議的分階段實作

### Phase A — 安全邊界（先做）
- 建立獨立的法律檢索 Edge Function，不改動既有一般暗星服務。
- 強制驗證 JWT；以使用者身分執行權限檢查。
- 定義結構化請求：`jurisdiction`、`domain`、`source_kind`、`law_name`、`article_number`、`case_number`、`search_terms`。
- 明確拒絕或排除個資欄位及原始案件敘述；不得默默把全文轉送外部。
- 對官方來源設定 timeout、大小限制、速率限制與錯誤回報。

### Phase B — 台灣法規
- 先驗證法務部官方 API 的實際規格、欄位、回應、授權與更新方式。
- 優先採用官方結構化資料；不要把 HTML 字串擷取結果當成已驗證法條。
- 建立法規版本與有效日期管理；保留來源 URL、擷取時間、修正日期與 hash。
- 在無法確認現行有效版本時，不輸出「現行法」的確定結論。

### Phase C — 裁判與憲法法庭資料
- 先確認司法院 API 帳號申請與服務時間限制；不得假設匿名或全天候存取。
- 以 JID／官方案號作為穩定識別；遵循官方資料異動、撤下與隱私規則。
- 釋憲資料與一般法院裁判分開索引，並保留各自官方來源。
- 在 API 無法使用時，退回官方網站連結或明確標示無法取得，不以猜測補資料。

### Phase D — 法律技能檢索
- 將 PR #548 的多領域 router 輸出作為候選領域提示，不視為法律結論。
- 先以領域、法域與來源類型過濾，再檢索法規／裁判；跨領域問題允許多領域並列。
- 回答需區分法條、裁判見解、學說／教材與模型推論，並逐項附來源。
- 個案資料只留在 AIVAULT 受控工作階段，不混入一般暗星聊天記憶。

## 6. 未完成／不可宣稱

- NOT VERIFIED：法務部官方 API 的實際連線、回應格式、配額與完整欄位。
- NOT VERIFIED：司法院 API 帳號是否已申請、是否可供本專案使用。
- NOT VERIFIED：目前前端呼叫 `legal-research` 的完整欄位契約與實際流量。
- NOT VERIFIED：現有 11 筆來源逐筆法域、權利、版本與有效日期。
- NOT IMPLEMENTED：安全隔離的新法律檢索 Edge Function。
- NOT IMPLEMENTED：官方法規／裁判的結構化同步、索引與版本追蹤。
- NOT IMPLEMENTED：模型驅動的法律意圖辨識與跨領域檢索推理。

本盤點沒有修改 Supabase、沒有部署 Edge Function、沒有合併 PR，也沒有觸及第二基地。
