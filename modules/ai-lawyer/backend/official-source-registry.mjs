/**
 * Official Taiwan legal source registry.
 * Metadata and URL builders only; no network, parsing, indexing, or legal advice.
 */
export const OFFICIAL_SOURCE_REGISTRY_VERSION = "tw-official-legal-sources.v2";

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
    instrumentLevel: "law_or_order",
    provider: "法務部資訊處",
    title: "全國法規資料庫官方單部法規頁面",
    officialPortal: "https://law.moj.gov.tw/",
    pageUrlTemplate: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode={PCODE}",
    updateFrequency: "weekly_friday",
    freshnessNote: "官方網站說明每週五定期更新；當週公布的法律及命令，完成整編後於下週五上線。",
    requiredAttribution: "全國法規資料庫，法務部",
    status: "OFFICIAL_PAGE_AND_UPDATE_POLICY_VERIFIED_PAGE_HTML_NOT_PARSED",
    limitations: Object.freeze([
      "用於單部法規的官方頁面核對，不等於可批次下載的完整法規庫。",
      "頁面內容仍須按使用者指定的適用日期核對修法、生效及廢止狀態。",
      "本專案尚未實作頁面擷取、HTML parser 或資料庫寫入。",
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
