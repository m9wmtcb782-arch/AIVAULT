// AIVAULT AI LAWYER — Bot 02 Wave 4：施行日期解析器單元測試
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import {
  rocDateToIso, cnOrArabicToInt, splitLawHistories, resolveHistoryEntry, resolveLawEffectiveDate, summarizeCoverage,
} from "../ingest/effective-date-resolver.mjs";

test("民國日期轉 ISO：中文、阿拉伯數字、民國／中華民國前綴", () => {
  assert.equal(rocDateToIso("中華民國七十二年一月一日"), "1983-01-01");
  assert.equal(rocDateToIso("民國110年1月13日"), "2021-01-13");
  assert.equal(rocDateToIso("一百十五年八月十七日"), "2026-08-17");
  assert.equal(rocDateToIso("十八年十月十日"), "1929-10-10");
  assert.equal(rocDateToIso("一一五年三月十四日"), "2026-03-14");
  assert.equal(rocDateToIso("九十年二月三十日"), null, "不存在的日期不得產生結果");
  assert.equal(rocDateToIso("沒有日期"), null);
  assert.equal(cnOrArabicToInt("一百十五"), 115);
  assert.equal(cnOrArabicToInt("24"), 24);
});

test("明確施行日期：「並自中華民國七十二年一月一日施行」「自一百十二年一月一日施行」", () => {
  const a = resolveHistoryEntry("中華民國七十一年一月四日總統令修正公布第 8、14 條條文；並自中華民國七十二年一月一日施行");
  assert.equal(a.effective_from, "1983-01-01");
  assert.equal(a.basis, "MOJ_TEXT_EXPLICIT");
  assert.equal(a.verification_status, "NOT VERIFIED", "未經公報人工覆核，不得標 CONFIRMED");
  const b = resolveHistoryEntry("中華民國一百十年一月十三日總統華總一義字第 11000001891 號令修正公布第 12 條條文；並自一百十二年一月一日施行");
  assert.equal(b.effective_from, "2023-01-01");
  const c = resolveHistoryEntry("中華民國一百十五年三月十三日總統華總一義字第 11500025171 號令修正公布第 79-1 條條文；並自一百十五年三月十四日施行");
  assert.equal(c.effective_from, "2026-03-14");
  const d = resolveHistoryEntry("中華民國八十八年二月三日總統令制定公布全文 175 條；依第 175 條規定：自九十年一月一日施行");
  assert.equal(d.effective_from, "2001-01-01");
});

test("「自公布日施行」：依中央法規標準法第 13 條第三日起算，公報日未驗證 → 保持 null", () => {
  for (const s of [
    "中華民國一百十二年十一月二十九日總統令修正公布第 77-1 條條文；並自公布日施行",
    "中華民國一百十五年一月十四日總統令制定公布全文 20 條；並自發布日施行",
  ]) {
    const r = resolveHistoryEntry(s);
    assert.equal(r.effective_from, null);
    assert.equal(r.reason, "EFFECTIVE_DATE_UNKNOWN");
    assert.equal(r.detail, "THIRD_DAY_RULE_GAZETTE_DATE_NOT_VERIFIED");
    assert.equal(r.verification_status, "NOT VERIFIED");
    assert.ok(r.promulgation_date, "仍記錄公布日供人工覆核");
  }
});

test("單純公布、未寫施行日期 → null + PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE", () => {
  const r = resolveHistoryEntry("中華民國一百十五年十一月二十日總統華總一義字第 11500114671號令修正公布第 185-3 條條文");
  assert.equal(r.effective_from, null);
  assert.equal(r.reason, "EFFECTIVE_DATE_UNKNOWN");
  assert.equal(r.detail, "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE");
});

test("「施行日期由行政院定之」／「以命令定之」／「另定之」 → null + AUTHORITY_TO_DESIGNATE", () => {
  for (const s of [
    "中華民國九十年十月二十四日總統令修正公布全文 15 條；施行日期由行政院定之",
    "中華民國九十年十月二十四日總統令修正公布全文 15 條；施行日期，由行政院以命令定之",
    "中華民國八十八年四月二十一日總統令增訂公布第 166-1 條條文；施行日期，由行政院會同司法院另定之",
  ]) {
    const r = resolveHistoryEntry(s);
    assert.equal(r.effective_from, null, s);
    assert.equal(r.detail, "AUTHORITY_TO_DESIGNATE", s);
  }
  const later = resolveHistoryEntry("中華民國一百零二年五月二十二日總統令修正公布名稱及全文 13 條；依第 13 條規定：施行日期，由司法院定之中華民國一百零二年五月二十四日司法院令定自一百零二年七月一日施行");
  assert.equal(later.effective_from, null);
  assert.equal(later.detail, "DESIGNATED_BY_LATER_ORDER_NEEDS_REVIEW");
});

test("部分條文分別施行（除…外／但…／第 X 條自…） → null + SPLIT_ARTICLE_EFFECTIVE_DATES", () => {
  for (const s of [
    "中華民國一百零五年十二月二十一日總統令修正公布第 23 條條文；並自公布日施行；但第 34 條第 2 項規定，施行日期由行政院定之；第37 條第 1 項規定及第 38 條條文，自一百零六年一月一日施行",
    "中華民國一百十二年十二月十五日總統令修正公布第 198 條條文；除第 206 條第 4、5 項、第 208、211-1 條自公布後五個月施行外，自公布日施行",
    "中華民國一百零一年六月十三日總統令修正公布第 2、4、13 條條文；依第 13 條規定：第 2 條自一百零一年七月三十日施行，第 4 條自公布日施行",
  ]) {
    const r = resolveHistoryEntry(s);
    assert.equal(r.effective_from, null, s);
    assert.equal(r.detail, "SPLIT_ARTICLE_EFFECTIVE_DATES", s);
  }
});

test("相對期間「自公布後六個月施行」不自動推算 → null", () => {
  const r = resolveHistoryEntry("中華民國一百十五年八月十七日總統令修正公布第 1223 條條文；並自公布六個月後施行");
  assert.equal(r.effective_from, null);
  assert.equal(r.detail, "RELATIVE_PERIOD_NOT_COMPUTED");
});

test("LawHistories 切割：換行與空白正規化、序號遞增", () => {
  const h = "1.中華民國十八年五月二十三日國民政府制定公布總則編全文 152 條；並自中華民國十八年十月十日施行\r\n2.中華民國十八年十一月二十二日國民政府制定公布債編全文 604 條\r\n   ；並自中華民國十九年五月五日施行";
  const es = splitLawHistories(h);
  assert.equal(es.length, 2);
  assert.match(es[1].text, /十九年五月五日施行$/);
});

test("LawEffectiveDate=99991231 或 LawEffectiveNote 非空 → 保持 null", () => {
  const r = resolveLawEffectiveDate({ LawName: "X", LawHistories: "1.中華民國一百十年一月十三日總統令修正公布第 1 條條文；並自一百十二年一月一日施行", LawEffectiveDate: "99991231" });
  assert.equal(r.effective_from, null);
  assert.equal(r.detail, "LAW_EFFECTIVE_DATE_99991231_NOT_YET_EFFECTIVE");
  const n = resolveLawEffectiveDate({ LawName: "Y", LawHistories: "1.中華民國一百十年一月十三日總統令修正公布第 1 條條文；並自一百十二年一月一日施行", LawEffectiveNote: "第 2 條施行日期另定" });
  assert.equal(n.effective_from, null);
  assert.equal(n.detail, "LAW_EFFECTIVE_NOTE_PRESENT");
});

const CHLAW = process.env.MOJ_CHLAW_PATH ?? "/workspace/bot02-ai-lawyer/law/ChLaw.json";
test("真實六法：現行版本全部保守保持 null（與 MOJ 原文一致）", { skip: !existsSync(CHLAW) && "本機無 ChLaw.json" }, () => {
  const j = JSON.parse(readFileSync(CHLAW, "utf8").replace(/^\uFEFF/, ""));
  const six = { B0000001: "LAW_EFFECTIVE_DATE_99991231_NOT_YET_EFFECTIVE", C0000001: "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE", B0010001: "THIRD_DAY_RULE_GAZETTE_DATE_NOT_VERIFIED", C0010001: "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE", A0030055: "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE", N0030001: "PLAIN_PROMULGATION_NO_EFFECTIVE_CLAUSE" };
  const got = {};
  for (const l of j.Laws) {
    const code = l.LawURL?.match(/pcode=(\w+)/)?.[1];
    if (code in six) got[code] = resolveLawEffectiveDate(l);
  }
  assert.equal(Object.keys(got).length, 6);
  for (const [code, detail] of Object.entries(six)) {
    assert.equal(got[code].effective_from, null, code);
    assert.equal(got[code].reason, "EFFECTIVE_DATE_UNKNOWN", code);
    assert.equal(got[code].detail, detail, code);
  }
  // 六法歷史沿革中的明確日期仍可正確解析
  const civil = j.Laws.find((l) => /pcode=B0000001/.test(l.LawURL));
  const e5 = splitLawHistories(civil.LawHistories).find((e) => e.n === 5);
  assert.equal(resolveHistoryEntry(e5.text).effective_from, "1983-01-01");
  const apa = j.Laws.find((l) => /pcode=A0030055/.test(l.LawURL));
  assert.equal(resolveHistoryEntry(splitLawHistories(apa.LawHistories)[0].text).effective_from, "2001-01-01");
});

test("全部 1,351 部法律：統計加總一致，且沒有任何結果標為 CONFIRMED", { skip: !existsSync(CHLAW) && "本機無 ChLaw.json" }, () => {
  const j = JSON.parse(readFileSync(CHLAW, "utf8").replace(/^\uFEFF/, ""));
  const rs = j.Laws.map((l) => resolveLawEffectiveDate(l));
  const s = summarizeCoverage(rs);
  assert.equal(s.total, 1351);
  assert.equal(s.resolved_explicit + s.unknown, 1351);
  assert.ok(rs.every((r) => r.verification_status === "NOT VERIFIED"));
  assert.ok(rs.every((r) => r.effective_from === null || /^\d{4}-\d{2}-\d{2}$/.test(r.effective_from)));
});
