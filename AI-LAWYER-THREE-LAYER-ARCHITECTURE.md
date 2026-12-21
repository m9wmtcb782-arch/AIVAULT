# AIVAULT AI 律師：三層知識架構與法律資料版本治理

狀態：設計規格（待 Bot 01–04 整合與驗收）
適用範圍：第一基地 AIVAULT；第一階段臺灣法，資料模型保留跨法域擴充能力。
原則：零支出、來源可追溯、案件隔離、歷史版本不可覆蓋、未查證不得冒充已查證。

## 1. 核心架構

12 個法律推理引擎共用三層知識架構，由 AI 律師主控大腦調度：

1. 固定法律知識庫：法規、修正沿革、判決、憲法法庭裁判、解釋、行政規則、函釋、立法理由及經授權的研究資料。
2. 即時網路搜尋：即時檢索官方法規／裁判來源；新聞與公開輿論另行標記為背景資訊，不得當作法源或案件證據。
3. 案件專屬記憶：每案獨立保存當事人陳述、訪談、時間軸、人物關係、文件、證據、爭點、法律分析、對方主張、行動紀錄及版本化結論。

主控大腦負責理解、追問、資料調度、引擎協作、決策及建議。前端提供當事人即時語音／影像互動、案情敘述、文件展示及追問；輸出包含語音建議、行動步驟、法律文件草稿及風險評估。

## 2. 三層資料邊界

### 2.1 固定法律知識庫
- 保存正式來源的原始識別資訊、擷取內容、內容雜湊、版本及來源網址。
- 新修法或新裁判以新版本新增，不得 UPDATE 覆蓋舊版正文。
- 以法律事件日期、行為日期、程序日期及法規施行日期判斷適用版本；不能一律套用今日最新法。
- 每次檢索記錄查詢時間、資料庫版本、命中版本及查證狀態。

### 2.2 即時網路搜尋
- 優先官方網站與官方開放資料；非官方網站須標明來源類型與可信度限制。
- 搜尋結果保存 URL、標題、發布／更新日期、擷取時間、摘要或原文快照（僅在授權允許時）、內容雜湊及查證狀態。
- 新聞及輿論分析需標示樣本來源、時間範圍、涵蓋限制及代表性不足；不得把網路聲量推論成法院見解。
- 不得將案件機密、可識別當事人資料或未公開證據送入公開搜尋查詢。

### 2.3 案件專屬記憶
- 所有案件資料必須綁定 case_id、建立者及授權案件成員。
- 當事人陳述、AI 推論、第三方主張、客觀文件及已查證事實須分型保存。
- 文件與證據保存原始檔雜湊、上傳者、上傳時間、取得方式、頁碼／段落定位、保管鏈及真實性狀態。
- 案件記憶採追加式事件紀錄；更正以新事件記錄，不抹除原始陳述及歷史分析。
- RLS 必須維持啟用，依案件成員授權隔離；不得以 service role 繞過案件授權。

## 3. 每筆法律資料的最低中繼資料

所有法律知識庫紀錄至少應包含：

- source_id：穩定識別碼
- source_type：statute / regulation / judgment / constitutional_decision / interpretation / administrative_rule / legislative_reason / scholarship / news / public_sentiment
- jurisdiction：法域
- issuing_authority：發布機關／法院
- official_title：正式名稱
- citation_number：法規字號、裁判案號或正式引註
- source_url：原始來源網址
- retrieved_at：系統實際擷取時間（UTC）
- published_at：發布日期（若來源提供）
- updated_at：來源更新時間（若來源提供）
- effective_from、effective_to：生效起訖日；未知時保持 NULL，不得猜測
- promulgated_at：公布／發布日期（適用時）
- version_id：不可變版本識別碼
- supersedes_version_id：被本版本取代的前一版本（若有）
- content_hash_sha256：保存內容的 SHA-256
- license_name、license_url、license_scope：授權名稱、授權條款網址及允許用途；未知時標 LICENSE_NOT_VERIFIED
- verification_status：VERIFIED / NOT_VERIFIED / REQUIRES_REVIEW / BLOCKED
- verified_at、verified_by、verification_method：查證時間、人員／程序及方法
- ingestion_run_id：匯入批次識別碼
- raw_snapshot_ref：原始快照儲存參照（須符合授權）
- parser_version：解析器版本
- record_status：ACTIVE / SUPERSEDED / RETRACTED / QUARANTINED

欄位缺漏不得以推測補齊。來源未提供的日期應為 NULL，並標記缺漏狀態。

## 4. 法規與裁判的不可覆蓋版本模型

採「來源主檔 + 不可變版本表 + 法律事件／適用期間」模型：

- source 主檔只保存來源身分及穩定識別。
- source_version 每次新增一筆版本，正文與 hash 不可變。
- amendment_event 保存修法公布日、施行日、修正條文、修正前後版本關係及官方依據。
- 法規條文需保存 article_id、條次、項款、版本起訖及完整文本。
- 同一條文跨版本以穩定 article_id 關聯，不以條號作唯一鍵。
- 舊版本不刪除、不覆寫；撤銷、廢止或更正均新增事件及版本狀態。
- 查詢支援「截至指定日期有效版本」與「指定案件事件日期適用版本」。
- 若施行日期、過渡條款或法律適用規則不明，回傳 REQUIRES_REVIEW，不可自行判定。

判斷適用法時，至少收集：相關行為／交易日期、損害或結果發生日、起訴／聲請日、程序階段及過渡條款。不同法律可能有不同時點規則，必須逐項檢查。

## 5. 案件記憶與證據資料治理

案件資料最低欄位：
- case_id、tenant_id、created_by、authorized_member_ids
- item_id、item_type、created_at、recorded_at、event_time
- actor_id、speaker_role、statement_type
- content、file_ref、content_hash_sha256
- provenance、source_item_ids、page_or_segment
- authenticity_status、admissibility_status、verification_status
- confidentiality_level、retention_policy、consent_record_ref
- supersedes_item_id、correction_reason

案件錄音、影像及文件收集前須取得適當告知與同意。原始證據、OCR／語音辨識結果、AI 摘要及人工確認結果分開保存。AI 摘要不得取代原始證據。

## 6. 12 個引擎的共用資料輸入契約

每個引擎執行時，主控大腦應提供：
- case_context：案件專屬記憶及授權範圍
- legal_knowledge_snapshot：固定知識庫命中版本與有效日期
- live_search_results：即時搜尋結果及擷取時間
- evidence_index：證據索引、來源鏈及查證狀態
- temporal_context：案件關鍵日期與待判定法律時點
- provenance_manifest：本次分析實際使用的資料來源清單
- uncertainty_register：缺漏、矛盾、未查證及模型限制

12 引擎不得自行跨案件查詢；不得自行把 NOT_VERIFIED 資料升級為 VERIFIED；不得生成不存在的法條、案號、裁判內容或來源。每個結論需能回溯至事實 ID、證據 ID、法律版本 ID 及來源 ID。

## 7. 即時互動與法律解決方案

互動流程：
1. 當事人即時語音／影像敘述案情及展示文件。
2. 系統將語音辨識、影像 OCR 與原始媒體分開保存，向當事人確認辨識結果。
3. 主控大腦追問時間、人物、行為、目的、損害、程序進度及證據缺口。
4. 建立案件時間軸、人物關係、事實清單及證據索引。
5. 查詢固定法律知識庫與即時官方來源，必要時才檢索公開新聞／輿論。
6. 調度 12 引擎與六輪攻防，保留不利事實及不確定性。
7. 產出法律依據、適用版本、相反見解、風險、待補證據、行動步驟及文件草稿。

語音／影像能力須另行驗證瀏覽器支援、延遲、同意管理及零成本限制；不可把一般語音辨識或 2D 表情動畫宣稱為已完成的即時 3D 律師。

## 8. 安全、授權與零支出

- 不停用 RLS，不將案件資料設為公開，不在前端暴露 service-role key。
- 每次 API 呼叫先驗證登入身分、案件成員資格及操作權限。
- 儲存採私有 bucket；檔案存取使用短效授權連結及案件權限檢查。
- 法律資料授權不明時不做大量下載或公開再散布；先確認授權範圍。
- 免費額度耗盡即停止並回報，不轉付費服務，不自動啟用試用或升級。
- 不更動既有暗星、曙光、天衡或協作池功能；實作以獨立模組、獨立函式及可回復變更進行。

## 9. 驗收條件

1. 能對同一法條查出不同歷史版本，且舊版本正文 hash 不變。
2. 能依案件日期呈現可能適用版本，並明確指出過渡條款／日期不明的情況。
3. 每一項法律結論都附 source_id、version_id、effective date、retrieved_at 及 verification_status。
4. 新聞／輿論永遠與法源、證據分區呈現。
5. 兩個不同案件的使用者無法互相讀取案件記憶、證據或媒體。
6. 更正案件陳述後仍可追溯原始紀錄與更正原因。
7. 12 個引擎均可取得同一份 provenance manifest，並揭露缺漏與不利事實。
8. 沒有真實來源、模型或授權時，系統明確回報 NOT VERIFIED／BLOCKED，不產生虛構結論。
9. 語音、影像、3D 化身、即時搜尋、正式資料匯入分別驗收，不以靜態展示頁代替。
10. 所有新增資料庫變更均須提供可回復方案；未經容量、授權及 RLS 檢查，不執行大規模匯入。

## 10. 目前狀態

本文件是架構與驗收規格，不代表資料已匯入、即時搜尋已連線、3D 律師已完成或案件記憶已部署。上述功能均須以實際測試結果標記 CONFIRMED、NOT VERIFIED、REQUIRES TEST 或 BLOCKED。
