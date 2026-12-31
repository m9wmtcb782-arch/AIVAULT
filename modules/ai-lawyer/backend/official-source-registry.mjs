/**
 * Official Taiwan legal source registry.
 *
 * Source records are metadata only: this module performs no network requests,
 * downloads, parsing, indexing, or legal interpretation.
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
    // Current resource link shown on the official dataset page (2026-12-31).
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML",
    officialPortal: "https://law.moj.gov.tw/",
    format: "XML",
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
      "官方線上資料庫可能比下載檔更新；回答前應核對法規官方頁面及有效日期。",
      "目前資源連結已由官方資料集頁確認，但本次下載未成功；XML 實際 schema、編碼、檔案大小與內容仍未驗證。",
    ]),
    status: "SOURCE_URL_VERIFIED_DOWNLOAD_BLOCKED_SCHEMA_NOT_VERIFIED",
  }),
  taiwan_order_xml: Object.freeze({
    id: "taiwan_order_xml",
    jurisdiction: "TW",
    sourceKind: "statute",
    instrumentLevel: "order",
    provider: "法務部資訊處",
    title: "中文法規_命令資料檔下載",
    datasetUrl: "https://data.gov.tw/dataset/18290",
    // Current official dataset resource link; endpoint is identified but download is blocked here.
    downloadUrl: "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CM&DType=XML",
    officialPortal: "https://law.moj.gov.tw/",
    format: "XML",
    fee: "free",
    license: "政府資料開放授權條款-第1版",
    updateFrequency: "monthly",
    requiredAttribution: "全國法規資料庫，法務部",
    verifiedFields: Object.freeze([
      "法規性質", "法規名稱", "法規網址", "法規類別", "最新異動日期",
      "生效日期", "生效內容", "廢止註記", "是否英譯註記", "英文法規名稱",
      "附件", "沿革內容", "條號", "條文內容",
    ]),
    limitations: Object.freeze([
      "平台標示更新頻率為每月；不可視為即時資料。",
      "官方線上資料庫可能比下載檔更新；回答前應核對法規官方頁面及有效日期。",
      "目前資源連結已由官方資料集頁確認，但本次下載未成功；XML 實際 schema、編碼、檔案大小與內容仍未驗證。",
    ]),
    status: "SOURCE_URL_VERIFIED_DOWNLOAD_BLOCKED_SCHEMA_NOT_VERIFIED",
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
  // MOJ law and order feeds are the general Taiwan statutory corpus.
  // Domain filtering belongs to the future normalized index, not this registry.
  return Object.values(OFFICIAL_LEGAL_SOURCES);
}
