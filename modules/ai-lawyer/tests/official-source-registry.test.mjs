import test from "node:test";
import assert from "node:assert/strict";
import {
  OFFICIAL_LEGAL_SOURCES,
  getOfficialLegalSource,
  getOfficialLegalSourcesForDomain,
} from "../backend/official-source-registry.mjs";

test("registers the official free Taiwan law XML resource", () => {
  const source = getOfficialLegalSource("taiwan_law_xml");
  assert.equal(source.provider, "法務部資訊處");
  assert.equal(source.fee, "free");
  assert.equal(source.resourceLabel, "XML");
  assert.equal(source.format, "XML");
  assert.equal(source.license, "政府資料開放授權條款-第1版");
  assert.equal(source.downloadUrl, "https://sendlaw.moj.gov.tw/PublicData/GetFile.ashx?AuData=CF&DType=RAW_XML");
  assert.ok(source.verifiedFields.includes("生效日期"));
  assert.ok(source.verifiedFields.includes("廢止註記"));
});

test("keeps laws and orders as distinct source classes", () => {
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_xml.instrumentLevel, "law");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.instrumentLevel, "order");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.resourceLabel, "ZIP");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.format, "UNVERIFIED_ARCHIVE");
  assert.notEqual(
    OFFICIAL_LEGAL_SOURCES.taiwan_law_xml.downloadUrl,
    OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.downloadUrl,
  );
});

test("does not claim monthly downloadable data is real-time", () => {
  for (const source of Object.values(OFFICIAL_LEGAL_SOURCES)) {
    assert.equal(source.updateFrequency, "monthly");
    assert.ok(source.status.includes("DOWNLOAD_BLOCKED"));
    assert.ok(source.limitations.some((item) => item.includes("不可視為即時資料")));
  }
});

test("maps supported legal domains to both official source feeds", () => {
  const sources = getOfficialLegalSourcesForDomain("civil");
  assert.equal(sources.length, 2);
  assert.equal(getOfficialLegalSourcesForDomain("unknown").length, 0);
});
