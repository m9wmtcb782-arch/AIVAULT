/**
 * Official Taiwan legal source registry.
 *
 * Metadata only. No network requests, downloads, parsing, indexing, or legal advice.
 */
export const OFFICIAL_SOURCE_REGISTRY_VERSION = "tw-official-legal-sources.v1";

export const OFFICIAL_LEGAL_SOURCES = Object.freeze({
  taiwan_law_xml: Object.freeze({
    id: "taiwan_law_xml",
    jurisdiction: "TW",
    sourceKind: "statute",
    instrumentLevel: "law",
    provider: "法務部資訊處",
    title: "中文法規_法律資料檔下載",
    datasetUrl: "https://data.gov.tw/dataset/18289",
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML",
    resourceLabel: "XML",
    format: "XML",
    officialPortal: "https://law.moj.gov.tw/",
    fee: "free",
    license: "政府資料開放授權條款-第1版",
    updateFrequency: "monthly",
    requiredAttribution: "全國法規資料庫，法務部",
    verifiedFields: Object.freeze([
      "法規性質", "法規名稱", "法規網址", "法規類別", "最新異動日期",
      "生效日期", "生效內容", "廢止註記", "是否英譯註記", "英文法規名稱",
      "附件", "沿革內容", "前言", "編章節", "條文",
    ]),
    limitations: Object.freeze([
      "平台標示更新頻率為每月；不可視為即時資料。",
      "官方線上資料庫可能比下載檔更新；回答前應核對官方法規頁面及有效日期。",
      "官方頁面列出 XML 資源，但下載端點目前無法由本執行環境取得；實際位元組、schema、編碼及資料量未驗證。",
    ]),
    status: "RESOURCE_LINK_VERIFIED_DOWNLOAD_BLOCKED_SCHEMA_NOT_VERIFIED",
  }),
  taiwan_order_xml: Object.freeze({
    id: "taiwan_order_xml",
    jurisdiction: "TW",
    sourceKind: "statute",
    instrumentLevel: "order",
    provider: "法務部資訊處",
    title: "中文法規_命令資料檔下載",
    datasetUrl: "https://data.gov.tw/dataset/18290",
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML",
    resourceLabel: "ZIP",
    format: "UNVERIFIED_ARCHIVE",
    officialPortal: "https://law.moj.gov.tw/",
    fee: "free",
    license: "政府資料開放授權條款-第1版",
    updateFrequency: "monthly",
    requiredAttribution: "全國法規資料庫，法務部",
    verifiedFields: Object.freeze([
      "法規性質", "法規名稱", "法規網址", "法規類別", "最新異動日期",
      "生效日期", "生效內容", "廢止註記", "是否英譯註記", "英文法規名稱",
      "附件", "沿革內容", "前言", "條號", "條文內容",
    ]),
    limitations: Object.freeze([
      "平台標示更新頻率為每月；不可視為即時資料。",
      "官方頁面資源標籤為 ZIP，連結參數含 DType=XML；實際回應檔案格式尚未取得，不能逕稱為 XML 或 ZIP 內容。",
      "官方資料集的命令類別包含施行細則；法律資料集本身不包含該等命令。",
      "下載端點目前無法由本執行環境取得；實際位元組、壓縮方式、schema、編碼及資料量未驗證。",
    ]),
    status: "RESOURCE_LINK_VERIFIED_DOWNLOAD_BLOCKED_FORMAT_SCHEMA_NOT_VERIFIED",
  }),
});

export function getOfficialLegalSource(sourceId) {
  return OFFICIAL_LEGAL_SOURCES[sourceId] || null;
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
