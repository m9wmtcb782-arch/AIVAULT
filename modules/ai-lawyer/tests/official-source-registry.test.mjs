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
test("distinguishes monthly archive cadence from weekly official portal updates",()=>{
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_xml.updateFrequency,"monthly");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_order_xml.updateFrequency,"monthly");
  assert.equal(OFFICIAL_LEGAL_SOURCES.taiwan_law_portal_page.updateFrequency,"weekly_friday");
  assert.ok(OFFICIAL_LEGAL_SOURCES.taiwan_law_portal_page.status.includes("VERIFIED"));
});
test("builds a fixed-host official law page URL from a validated pcode",()=>{
  assert.equal(buildOfficialLawPageUrl("B0000001"),"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001");
  assert.equal(buildOfficialLawPageUrl("C0000001"),"https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=C0000001");
  assert.equal(buildOfficialLawPageUrl("https://evil.example"),null);
  assert.equal(buildOfficialLawPageUrl(""),null);
});
test("maps supported legal domains to official sources",()=>{
  assert.equal(getOfficialLegalSourcesForDomain("civil").length,3);
  assert.equal(getOfficialLegalSourcesForDomain("unknown").length,0);
});
