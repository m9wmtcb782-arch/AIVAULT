import test from "node:test";
import assert from "node:assert/strict";
import {
  OFFICIAL_LEGAL_SOURCES,
  getOfficialLegalSource,
  getOfficialLegalSourcesForDomain,
  buildOfficialLawPageUrl,
} from "../backend/official-source-registry.mjs";

test("registers official free Taiwan law XML resource",()=>{
  const s=getOfficialLegalSource("taiwan_law_xml");
  assert.equal(s.provider,"法務部資訊處"); assert.equal(s.fee,"free");
  assert.equal(s.resourceLabel,"XML"); assert.equal(s.format,"XML");
  assert.equal(s.license,"政府資料開放授權條款-第1版");
  assert.ok(s.verifiedFields.includes("生效日期"));
});
test("keeps law and order source feeds separate",()=>{
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_xml.instrumentLevel,"law");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.instrumentLevel,"order");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.resourceLabel,"ZIP");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.format,"UNVERIFIED_ARCHIVE");
});
test("keeps official weekly and biweekly systems separate",()=>{
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_xml.updateFrequency,"monthly");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.updateFrequency,"monthly");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_portal_page.updateFrequency,"weekly_friday");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_moj_law_query.updateFrequency,"biweekly_friday");
  assert.ok(OFFICIAL_LEGAL_SOURCES.taiwan_law_portal_page.freshnessFields.includes("法規整編資料截止日"));
  assert.ok(OFFICIAL_LEGAL_SOURCES.taiwan_moj_law_query.searchableMaterialTypes.includes("行政函釋"));
});
test("builds a fixed-host official law page URL from a validated pcode",()=>{
  assert.equal(buildOfficialLawPageUrl("B0000001"),"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001");
  assert.equal(buildOfficialLawPageUrl("C0000001"),"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=C0000001");
  assert.equal(buildOfficialLawPageUrl("https://evil.example"),null);
  assert.equal(buildOfficialLawPageUrl(""),null);
});
test("maps supported legal domains to all registered official sources",()=>{
  assert.equal(getOfficialLegalSourcesForDomain("civil").length,4);
  assert.equal(getOfficialLegalSourcesForDomain("unknown").length,0);
});
