/**
 * AIVAULT AI Lawyer — Wave 7 contracts (Bot 04). Pure logic, no network.
 * - TW statutory period statute provenance: Bot 02 Wave 13 (origin/feat/ai-lawyer-bot02-data 7b5d6076)
 *   data/ai-lawyer/verified-period-statutes-snapshot.json, verbatim content_sha256 values (12 articles).
 *   Wave 8: 抗告 10 日 (民事訴訟法 487 / 刑事訴訟法 406) upgraded from PENDING to IN_SNAPSHOT, still NOT VERIFIED.
 * - Anonymized demo cases: fictional, labelled 「範例資料（虛構，非真實判例）」, never CONFIRMED.
 */
import { TW_STATUTORY_PERIOD_RULES } from "./wave3-contracts.js";

export const DEMO_LABEL = "範例資料（虛構，非真實判例）";
export const PENDING_GAZETTE_REVIEW = "NOT VERIFIED（待公報人工複核）";

export const PERIOD_STATUTES_SNAPSHOT = Object.freeze({
  snapshot_version: "verified-period-statutes-snapshot-v1",
  source_dataset: "全國法規資料庫 OpenAPI ChLaw.json",
  snapshot_sha256: "e4f197d8c5241a39d0f958e65541774e3c0618009b2c07516b1a912a00d01ef2",
  verification_status: "NOT VERIFIED",
  verification_note: "文字逐字取自全國法規資料庫開放資料；尚未與總統府公報逐字核對",
  articles: Object.freeze({
    "B0000001:125": Object.freeze({ pcode: "B0000001", law_name: "民法", article_no_raw: "第 125 條", content_sha256: "c7861e08ff8c6854bb95281afaa6b5438698d15db5e70fb194ccda925c3f650a" }),
    "B0000001:126": Object.freeze({ pcode: "B0000001", law_name: "民法", article_no_raw: "第 126 條", content_sha256: "8aff67f8eaeda9514f47486c17190b76dbc3aa12985bd2a50700d73d4e895139" }),
    "B0000001:127": Object.freeze({ pcode: "B0000001", law_name: "民法", article_no_raw: "第 127 條", content_sha256: "e09c0077e777bbd019341b1792da3a14ef3f8946e3f562fc029055a85e370736" }),
    "B0000001:197": Object.freeze({ pcode: "B0000001", law_name: "民法", article_no_raw: "第 197 條", content_sha256: "8aeb25a52919b20a6b6c629f496e113f96d780a26b58ee46655dcf7516974d93" }),
    "B0010001:440": Object.freeze({ pcode: "B0010001", law_name: "民事訴訟法", article_no_raw: "第 440 條", content_sha256: "a3fde28f8ab71f82603cbfcb8175c3d4c093eac78eecbdfbf157acf0219808a6" }),
    "B0010001:516": Object.freeze({ pcode: "B0010001", law_name: "民事訴訟法", article_no_raw: "第 516 條", content_sha256: "e94a78987b69bec9c0363fc15a3e8fe6f6dd7a0b14a0360838bbdf9a80d3fbcf" }),
    "C0010001:237": Object.freeze({ pcode: "C0010001", law_name: "刑事訴訟法", article_no_raw: "第 237 條", content_sha256: "3c97d78ed8c73163f8863b0302f88ac3c1eda63d7411f2687826d646d1055687" }),
    "C0010001:349": Object.freeze({ pcode: "C0010001", law_name: "刑事訴訟法", article_no_raw: "第 349 條", content_sha256: "53440837a28817cf7d6572458e08524c5b32cf23829a894b69969dd4070f9cb5" }),
    "A0030020:14": Object.freeze({ pcode: "A0030020", law_name: "訴願法", article_no_raw: "第 14 條", content_sha256: "d01e2d577115f3d70e78eff03525226bf7d2501235186898e2e053e61e2dfa0b" }),
    "A0030154:106": Object.freeze({ pcode: "A0030154", law_name: "行政訴訟法", article_no_raw: "第 106 條", content_sha256: "4089587ea2124ef00c79f87f0b05695e2764c13c90f96e451465347f8498a233" }),
    "B0010001:487": Object.freeze({ pcode: "B0010001", law_name: "民事訴訟法", article_no_raw: "第 487 條", content_sha256: "a6e672811e90223611154e4d1103ec34e54a6d065992430310ebdda22f41f050" }),
    "C0010001:406": Object.freeze({ pcode: "C0010001", law_name: "刑事訴訟法", article_no_raw: "第 406 條", content_sha256: "eb9424e5217ad22acf4af39bb6188821bed08ae46c8fc098b26b320501deaf48" }),
  }),
});

export const CORE_PERIOD_STATUTE_KEYS = Object.freeze(Object.keys(PERIOD_STATUTES_SNAPSHOT.articles));

/** Wave 7 additions (民法 126/127、民事訴訟法 516) live in wave3-contracts TW_STATUTORY_PERIOD_RULES. */
export const ALL_PERIOD_RULES = TW_STATUTORY_PERIOD_RULES;

/** rule_id -> statute keys (pcode:article) */
export const PERIOD_RULE_STATUTES = Object.freeze({
  civil_general_15y: ["B0000001:125"],
  civil_periodic_5y: ["B0000001:126"],
  civil_short_2y: ["B0000001:127"],
  civil_tort_2y_10y: ["B0000001:197"],
  civil_appeal_20d: ["B0010001:440"],
  payment_order_objection_20d: ["B0010001:516"],
  criminal_complaint_6m: ["C0010001:237"],
  criminal_appeal_20d: ["C0010001:349"],
  admin_appeal_30d: ["A0030020:14"],
  admin_litigation_2m: ["A0030154:106"],
  interlocutory_appeal_10d: ["B0010001:487", "C0010001:406"],
});

/** Wave 7 compatibility export: the two 抗告 articles are now in the Wave 13 snapshot (no longer PENDING). */
export const INTERLOCUTORY_PENDING_ARTICLES = Object.freeze([]);

export function periodStatuteProvenance(ruleId, jurisdiction = "TW") {
  const locked = jurisdiction !== "TW";
  const rule = ALL_PERIOD_RULES[ruleId] || null;
  const base = { rule_id: ruleId, rule_label: rule ? rule.label : null, jurisdiction, locked, execution_status: "RULE_ONLY", snapshot_version: PERIOD_STATUTES_SNAPSHOT.snapshot_version, snapshot_sha256: PERIOD_STATUTES_SNAPSHOT.snapshot_sha256 };
  if (locked) return { ...base, lock_notice: "非臺灣法域：停用臺灣法定期間公式，法條出處不顯示，須由當地執業律師查證。", articles: [] };
  if (!rule) return { ...base, articles: [], unknown_rule: true };
  const articles = (PERIOD_RULE_STATUTES[ruleId] || []).map((k) => { const a = PERIOD_STATUTES_SNAPSHOT.articles[k]; return { key: k, ...a, citation: a.law_name + a.article_no_raw, snapshot_status: "IN_SNAPSHOT" }; });
  return { ...base, articles, snapshot_status: "IN_SNAPSHOT", verification_status: "NOT VERIFIED", verification_marker: PENDING_GAZETTE_REVIEW, note: PERIOD_STATUTES_SNAPSHOT.verification_note };
}

/* ---------------- demo cases ---------------- */

const demoAttr = () => ({ origin_type: "CLIENT_STATEMENT", verification_status: "NOT VERIFIED", demo_label: DEMO_LABEL, fictional: true });

export const DEMO_CASES = Object.freeze([
  Object.freeze({
    demo_id: "labor_unpaid_wages",
    button_label: "勞資欠薪",
    title: "勞工資遣費與積欠工資爭議",
    case_summary: "【" + DEMO_LABEL + "】勞工甲主張任職於某公司期間，公司積欠 3 個月工資共新臺幣 120,000 元，並於資遣時未給付資遣費。公司稱勞工甲自行離職。",
    facts: ["勞工甲主張公司積欠 3 個月工資共新臺幣 120,000 元。", "公司於 2026-11-30 通知終止勞動契約。", "勞工甲於 2026-12-12 收到支付命令。", "公司主張勞工甲自行離職，無須給付資遣費。"],
    timeline: [
      { date: "2024-03-01", title: "勞工甲到職", source: "範例勞動契約" },
      { date: "2026-09-05", title: "公司開始積欠工資", source: "範例薪資單" },
      { date: "2026-11-30", title: "公司通知終止勞動契約", source: "範例通知書" },
      { date: "2026-10-15", title: "勞工甲以存證信函催告給付工資", source: "範例存證信函" },
    ],
    contract_text: "勞動契約（範例）\n乙方離職後三年內不得至同業任職，競業禁止期間三年。\n甲方得隨時終止本契約。\n乙方放棄一切抗辯。\n甲方：__________",
    opponent_brief: { brief_type: "answer", text: "被告否認積欠工資，原告已於2026年12月1日領取全部薪資。\n原告依勞動基準法第14條請求，並引用臺灣臺北地方法院112年度勞訴字第88號判決。\n原告請求之金額為新臺幣 150,000 元。" },
    issue_category: "labor_severance_overtime",
    limitation: { rule_id: "payment_order_objection_20d", dates: { service_date: "2026-12-12" } },
    fee: { type: "civil_first_property", amount: "120000" },
    document_type_index: 0,
  }),
  Object.freeze({
    demo_id: "lease_deposit",
    button_label: "租賃押金",
    title: "房屋租賃押金返還爭議",
    case_summary: "【" + DEMO_LABEL + "】承租人乙於租期屆滿並交還房屋後，出租人丙以房屋污損為由扣留押金新臺幣 40,000 元，迄今未返還。",
    facts: ["承租人乙已於 2026-10-31 交還房屋。", "出租人丙扣留押金新臺幣 40,000 元。", "出租人丙主張房屋污損需修繕。"],
    timeline: [
      { date: "2024-11-01", title: "簽訂房屋租賃契約並支付押金", source: "範例租約" },
      { date: "2026-10-31", title: "租期屆滿，承租人乙交還房屋", source: "範例點交紀錄" },
      { date: "2026-12-05", title: "承租人乙收到第一審判決", source: "範例判決" },
      { date: "2026-12-05", title: "承租人乙未收到第一審判決", source: "範例當事人陳述" },
    ],
    contract_text: "房屋租賃契約（範例）\n租賃期間屆滿，押金概不退還。\n出租人得隨時終止本租約。\n雙方合意以○○地方法院為第一審管轄法院。\n每月租金新臺幣 20,000 元。",
    opponent_brief: { brief_type: "answer", text: "被告否認原告已完成點交，房屋仍有污損。\n依民法第431條，被告得自押金扣除修繕費用新臺幣 40,000 元。\n原告於2026年11月20日始交還房屋。" },
    issue_category: "lease_deposit_repair",
    limitation: { rule_id: "civil_appeal_20d", dates: { service_date: "2026-12-05" } },
    fee: { type: "mediation_property", amount: "40000" },
    document_type_index: 2,
  }),
  Object.freeze({
    demo_id: "commercial_contract_breach",
    button_label: "商事契約違約",
    title: "買賣契約遲延交貨與違約金爭議",
    case_summary: "【" + DEMO_LABEL + "】買方丁與供應商戊簽訂採購契約，供應商戊遲延交貨且部分貨品未經驗收合格，買方丁請求違約金新臺幣 300,000 元，供應商戊主張違約金過高。",
    facts: ["供應商戊未於約定日期交貨。", "買方丁請求違約金新臺幣 300,000 元。", "供應商戊主張遲延不可歸責且違約金過高。"],
    timeline: [
      { date: "2026-02-10", title: "簽訂採購契約", source: "範例採購單" },
      { date: "2026-06-30", title: "約定交貨期限屆至，供應商戊未交貨", source: "範例採購單" },
      { date: "2026-07-20", title: "買方丁寄發存證信函催告", source: "範例存證信函" },
      { date: "2026-05-01", title: "部分貨品完成交貨", source: "範例簽收單" },
    ],
    contract_text: "採購契約（範例）\n乙方遲延交貨者，違約金每日按日計付契約總價千分之五。\n甲方於任何情形下不負任何責任。\n逾期未通知者視為續約，自動續約一年。\n契約總價新臺幣 3,000,000 元。",
    opponent_brief: { brief_type: "answer", text: "被告否認遲延交貨可歸責於被告，係因買方變更規格所致。\n被告依民法第252條主張違約金過高應予酌減。\n原告請求違約金新臺幣 300,000 元，被告否認此金額。\n被告於2026年4月1日已完成全部交貨。" },
    issue_category: "commercial_contract_breach",
    limitation: { rule_id: "civil_appeal_20d", dates: { service_date: "2026-12-08" } },
    fee: { type: "civil_first_property", amount: "300000" },
    document_type_index: 0,
  }),
  Object.freeze({
    demo_id: "criminal_negligent_injury",
    button_label: "刑法｜過失傷害告訴",
    title: "交通事故過失傷害刑事告訴",
    case_summary: "【去識別化虛構範例】【" + DEMO_LABEL + "】甲方騎乘機車行經臺北市某路口時，遭乙方駕駛自小客車闖紅燈擦撞，甲方經醫院診斷為右鎖骨骨折。甲方擬對乙方提出過失傷害告訴（刑法第 284 條），告訴乃論之罪告訴期間為 6 個月（刑事訴訟法第 237 條），距候選期間末日尚餘約 18 天。",
    facts: ["甲方於 2026-07-13 騎乘機車行經臺北市某路口，遭乙方駕駛之自小客車擦撞。", "甲方診斷證明書載明右鎖骨骨折，並有擦挫傷。", "甲方於 2026-07-13 知悉肇事者為乙方。", "乙方主張路口號誌不明，否認超速與闖紅燈。", "告訴乃論之罪告訴期間為 6 個月（刑事訴訟法第 237 條），須人工確認起算日。"],
    timeline: [
      { date: "2026-07-13", title: "路口發生車禍事故，甲方受傷", source: "範例道路交通事故當事人登記聯單" },
      { date: "2026-07-13", title: "醫院開立診斷證明書，載明右鎖骨骨折", source: "範例診斷證明書" },
      { date: "2026-07-28", title: "甲方收受道路交通事故初步分析研判表", source: "範例初步分析研判表" },
      { date: "2026-07-20", title: "乙方保險公司聯繫甲方洽談和解", source: "範例當事人陳述" },
    ],
    contract_text: "交通事故和解書（範例）\n甲方同意收受和解金後，放棄一切抗辯。\n乙方於任何情形下不負任何責任。\n甲方：__________",
    opponent_brief: { brief_type: "answer", text: "被告否認闖紅燈，主張路口號誌不明，且原告未注意車前狀況。\n被告否認超速，並依刑法第284條主張並無過失。\n被告主張原告於2026年7月13日亦有違規左轉。" },
    issue_category: "traffic_accident_tort",
    limitation: { rule_id: "criminal_complaint_6m", dates: { knowledge_date: "2026-07-13" } },
    fee: { type: "civil_first_property", amount: "360000" },
    document_type_index: 0,
    evidence_checklist: ["診斷證明書（右鎖骨骨折）", "道路交通事故當事人登記聯單", "道路交通事故現場圖與現場照片", "路口監視器或行車紀錄器影像", "道路交通事故初步分析研判表", "醫療費用收據"],
  }),
  Object.freeze({
    demo_id: "civil_tort_damages",
    button_label: "民法｜侵權損害賠償",
    title: "樓上漏水致裝潢受損之侵權損害賠償請求",
    case_summary: "【去識別化虛構範例】【" + DEMO_LABEL + "】樓上住戶管線長期漏水，致甲方天花板與木作裝潢受損，修繕估價新臺幣 360,000 元。對方拒絕賠償並主張屬管委會責任。甲方擬依民法第 184 條請求損害賠償，並留意民法第 197 條 2 年時效與民事訴訟法第 77-13 條第一審裁判費試算。",
    facts: ["甲方於 2025-01-10 發現天花板滲水，並知悉漏水來自樓上住戶管線。", "修繕估價單載明天花板與木作裝潢修繕費用新臺幣 360,000 元。", "對方拒絕賠償，主張漏水屬管委會公共管線責任。", "侵權行為損害賠償請求權，自知有損害及賠償義務人時起 2 年間不行使而消滅（民法第 197 條）。"],
    timeline: [
      { date: "2025-01-10", title: "甲方發現天花板滲水並通知樓上住戶", source: "範例當事人陳述" },
      { date: "2025-02-05", title: "抓漏業者出具漏水原因檢測報告", source: "範例檢測報告" },
      { date: "2025-03-01", title: "裝潢業者出具修繕估價單新臺幣 360,000 元", source: "範例估價單" },
      { date: "2025-02-20", title: "對方以存證信函拒絕賠償", source: "範例存證信函" },
    ],
    contract_text: "漏水修繕協議書（範例）\n樓上住戶於任何情形下不負任何責任。\n甲方放棄一切抗辯。\n甲方：__________",
    opponent_brief: { brief_type: "answer", text: "被告否認漏水係因被告專有管線所致，主張屬管委會公共管線責任。\n被告依民法第184條主張並無故意或過失。\n被告否認修繕費用新臺幣 360,000 元之必要性。\n被告主張原告於2025年1月10日始通知漏水。" },
    issue_category: "lease_deposit_repair",
    limitation: { rule_id: "civil_tort_2y_10y", dates: { knowledge_date: "2025-01-10", act_date: "2025-01-10" } },
    fee: { type: "civil_first_property", amount: "360000" },
    document_type_index: 0,
    evidence_checklist: ["漏水位置照片與影片（含日期）", "抓漏業者檢測報告", "裝潢修繕估價單與收據", "與樓上住戶及管委會之往來訊息或存證信函", "社區管線圖或管委會會議紀錄"],
  }),
]);

/**
 * Wave 8: demo dates are stored relative to DEMO_DATE_ANCHOR (the day the Wave 7 fixtures were written for)
 * and shifted by whole days so that (browser today - anchor) keeps every relative gap, inversion,
 * same-day contradiction and ≤30-day urgent alert identical on any future date.
 */
export const DEMO_DATE_ANCHOR = "2026-12-26";
const DAY_MS = 86400000;
const isoToUtc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const utcToIso = (t) => new Date(t).toISOString().slice(0, 10);

/** Local browser calendar date (same rule as the timeline alert card's todayIso). */
export function localTodayIso(now = new Date()) {
  if (typeof now === "string" && /^\d{4}-\d{2}-\d{2}$/.test(now)) return now;
  const d = now instanceof Date ? now : new Date(now);
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}

export function demoDateShiftDays(today = localTodayIso()) {
  return Math.round((isoToUtc(localTodayIso(today)) - isoToUtc(DEMO_DATE_ANCHOR)) / DAY_MS);
}

function shiftIso(iso, days) { return utcToIso(isoToUtc(iso) + days * DAY_MS); }

/** Shift ISO (2026-12-12) and Chinese (2026年12月1日) dates inside demo text. */
export function shiftDemoDatesInText(text, days) {
  if (typeof text !== "string" || !days) return text;
  return text
    .replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (m) => shiftIso(m, days))
    .replace(/(\d{4})年(\d{1,2})月(\d{1,2})日/g, (m, y, mo, d) => {
      const [yy, mm, dd] = shiftIso(y + "-" + String(mo).padStart(2, "0") + "-" + String(d).padStart(2, "0"), days).split("-").map(Number);
      return yy + "年" + mm + "月" + dd + "日";
    });
}

function shiftDeep(value, days) {
  if (typeof value === "string") return shiftDemoDatesInText(value, days);
  if (Array.isArray(value)) return value.map((v) => shiftDeep(v, days));
  if (value && typeof value === "object") { const o = {}; for (const [k, v] of Object.entries(value)) o[k] = shiftDeep(v, days); return o; }
  return value;
}

export function getDemoCase(id, today = localTodayIso()) {
  const c = DEMO_CASES.find((x) => x.demo_id === id);
  if (!c) return null;
  const shiftDays = demoDateShiftDays(today);
  const clone = shiftDeep(JSON.parse(JSON.stringify(c)), shiftDays);
  clone.demo_date_anchor = DEMO_DATE_ANCHOR;
  clone.demo_reference_date = localTodayIso(today);
  clone.demo_date_shift_days = shiftDays;
  clone.demo_label = DEMO_LABEL;
  clone.attribution = demoAttr();
  clone.facts = clone.facts.map((statement, i) => ({ id: "demo-fact-" + (i + 1), statement, ...demoAttr() }));
  clone.timeline = clone.timeline.map((e, i) => ({ ...e, status: "待確認", origin: "demo_fictional", ...demoAttr(), demo_seq: i + 1 }));
  return clone;
}

/** Scan demo content for obvious real-person identifiers (Taiwan ID, mobile, email). */
export function findPiiLike(value) {
  const s = JSON.stringify(value ?? "");
  const hits = [];
  for (const re of [/[A-Z][12]\d{8}/g, /09\d{2}-?\d{3}-?\d{3}/g, /[\w.+-]+@[\w-]+\.[\w.]+/g]) for (const m of s.matchAll(re)) hits.push(m[0]);
  return hits;
}

export function containsConfirmedStatus(value) {
  return /"verification_status":"CONFIRMED"|"evidence_tier":"CONFIRMED_EVIDENCE"|"status":"已確認"/.test(JSON.stringify(value ?? ""));
}
