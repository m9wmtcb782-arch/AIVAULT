/**
 * Official Taiwan legal source registry.
 * Metadata and URL builders only; no network, parsing, indexing, or legal advice.
 */
export const OFFICIAL_SOURCE_REGISTRY_VERSION = "tw-official-legal-sources.v3";

export const OFFICIAL_LEGAL_SOURCES = Object.freeze({
  taiwan_law_xml: Object.freeze({
    id: "taiwan_law_xml", jurisdiction: "TW", sourceKind: "statute",
    instrumentLevel: "law", provider: "法務部資訊處",
    title: "中文法規_法律資料檔下載",
    datasetUrl: "https://data.gov.tw/dataset/18289",
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML",
    resourceLabel: "XML", format: "XML",
    officialPortal: "https://law.moj.gov.tw/",
    fee: "free", license: "政府資料開放授權條款-第1版",
    updateFrequency: "monthly", requiredAttribution: "全國法規資料庫，法務部",
    verifiedFields: Object.freeze(["法規性質","法規名稱","法規網址","法規類別","最新異動日期","生效日期","生效內容","廢止註記","是否英譯註記","英文法規名稱","附件","沿革內容","前言","編章節","條文"]),
    limitations: Object.freeze([
      "資料集標示每月更新；不是即時法規來源。",
      "官方頁面列出 XML 資源，但本執行環境未取得下載位元組；schema、編碼及資料量未驗證。",
    ]),
    status: "RESOURCE_LINK_VERIFIED_DOWNLOAD_BLOCKED_SCHEMA_NOT_VERIFIED",
  }),
  taiwan_order_xml: Object.freeze({
    id: "taiwan_order_xml", jurisdiction: "TW", sourceKind: "statute",
    instrumentLevel: "order", provider: "法務部資訊處",
    title: "中文法規_命令資料檔下載",
    datasetUrl: "https://data.gov.tw/dataset/18290",
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML",
    resourceLabel: "ZIP", format: "UNVERIFIED_ARCHIVE",
    officialPortal: "https://law.moj.gov.tw/",
    fee: "free", license: "政府資料開放授權條款-第1版",
    updateFrequency: "monthly", requiredAttribution: "全國法規資料庫，法務部",
    verifiedFields: Object.freeze(["法規性質","法規名稱","法規網址","法規類別","最新異動日期","生效日期","生效內容","廢止註記","是否英譯註記","英文法規名稱","附件","沿革內容","前言","條號","條文內容"]),
    limitations: Object.freeze([
      "資料集標示每月更新；不是即時法規來源。",
      "頁面資源標籤為 ZIP，URL 參數含 DType=XML；實際回應格式未取得。",
      "命令資料集包含施行細則；法律資料集不包含此類命令。",
      "下載位元組、壓縮方式、schema、編碼及資料量未驗證。",
    ]),
    status: "RESOURCE_LINK_VERIFIED_DOWNLOAD_BLOCKED_FORMAT_SCHEMA_NOT_VERIFIED",
  }),
  taiwan_law_portal_page: Object.freeze({
    id: "taiwan_law_portal_page", jurisdiction: "TW", sourceKind: "statute",
    instrumentLevel: "law_or_order", provider: "法務部資訊處",
    title: "全國法規資料庫官方單部法規頁面",
    officialPortal: "https://law.moj.gov.tw/",
    pageUrlTemplate: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode={PCODE}",
    updateFrequency: "weekly_friday",
    freshnessFields: Object.freeze(["法規名稱","修正日期","生效狀態","法規類別","沿革","法規整編資料截止日"]),
    requiredAttribution: "全國法規資料庫，法務部",
    status: "FETCH_EXTRACT_PARSE_PIPELINE_ADDED_LIVE_FETCH_NOT_VERIFIED",
    limitations: Object.freeze([
      "官方頁面可見文字已核對；新增純文字解析器，可解析法規名稱、修正日期、類別、整編截止日及條文。",
      "新增限固定官方主機、PCode、逾時及回應大小的 HTML 擷取器；尚未以真實網路回應驗證。",
      "新增保守 HTML 可見文字近似擷取器及單頁 fetch-extract-parse 管線；未使用官方頁面專屬 DOM selector，尚未以官方原始 HTML fixture 驗證完整性。",\n      "生效狀態僅接受頁面明確標示欄位，不從條文文字推定。",
      "官方網站宣告每週五更新，當週公布法規於完成整編後下週五上線；每筆頁面仍須讀取其資料整編截止日。",
      "用於單部法規核對，不等於可批次下載的完整法規庫。",
      "管線尚未接入暗星前端或資料庫；不包含沿革、歷史版本、附件或函釋。",
    ]),
  }),
  taiwan_moj_law_query: Object.freeze({
    id: "taiwan_moj_law_query", jurisdiction: "TW", sourceKind: "legal_materials",
    instrumentLevel: "law_and_related_materials",
    provider: "法務部",
    title: "法務部綜合查詢",
    officialPortal: "https://mojlaw.moj.gov.tw/lawquery.aspx",
    updateFrequency: "biweekly_friday",
    freshnessFields: Object.freeze(["法規整編資料截止日"]),
    searchableMaterialTypes: Object.freeze(["法規","行政函釋","法規諮詢意見","法律問題座談","聲明異議決定書","憲法法庭判決","大法官解釋","判例"]),
    requiredAttribution: "法務部",
    status: "OFFICIAL_SEARCH_PAGE_AND_BIWEEKLY_POLICY_VERIFIED",
    limitations: Object.freeze([
      "此為 mojlaw.moj.gov.tw 綜合查詢系統，與 law.moj.gov.tw 全國法規資料庫單部法規頁面分開登錄。",
      "網站標示雙週五更新及法規整編資料截止日；不得把此更新頻率套用到另一官方網站。",
      "本專案尚未實作查詢表單提交、結果擷取或 HTML parser。",
    ]),
  }),
});

export function getOfficialLegalSource(sourceId) {
  return OFFICIAL_LEGAL_SOURCES[sourceId] || null;
}

export function buildOfficialLawPageUrl(pcode) {
  if (typeof pcode !== "string" || !/^[A-Za-z0-9]{4,16}$/.test(pcode)) return null;
  return "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=" + encodeURIComponent(pcode);
}

export function getOfficialLegalSourcesForDomain(domain) {
  const validDomains = new Set([
    "constitutional_administrative", "civil", "civil_procedure", "criminal",
    "criminal_procedure", "enforcement", "tax", "commercial_company",
    "labor_social", "intellectual_property", "international_comparative",
    "judgment_research", "litigation_strategy",
  ]);
  if (!validDomains.has(domain)) return [];
  return Object.values(OFFICIAL_LEGAL_SOURCES);
}
