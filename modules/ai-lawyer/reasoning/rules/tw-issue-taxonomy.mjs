/**
 * Wave 8：臺灣 8 類高頻實務案件爭點分類與證據清單（純規則）。
 *
 * - execution_status: "RULE_ONLY"、verification_status: "REQUIRES REVIEW"。
 * - 只列「條文檢索關鍵主題」，不寫死任何條文正文或條號內容；statute_text_pending_bot02: true。
 * - 證據清單中的文件存在不等於內容真實（document_existence_does_not_prove_authenticity: true）。
 * - 非 TW 法域時，不把臺灣分類當作準據法，並輸出跨境警語與 REQUIRES REVIEW。
 */
import { checkTwFormulaApplicability } from "../jurisdictions/jurisdiction-registry.mjs";

const ev = (id, label, note = null) => ({ evidence_id: id, label, note, document_existence_does_not_prove_authenticity: true });
const topic = (t) => ({ topic: t, statute_text_pending_bot02: true, verification_status: "REQUIRES REVIEW", note: "僅為檢索主題，條文內容與版本待 Bot 02 實庫核驗。" });
const issue = (id, label, sub = []) => ({ issue_id: id, label, sub_issues: sub.map(([sid, sl]) => ({ issue_id: sid, label: sl })) });

function cat(def) {
  return {
    ...def,
    jurisdiction: "TW",
    statute_text_pending_bot02: true,
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    document_existence_does_not_prove_authenticity: true,
  };
}

export const TW_ISSUE_TAXONOMY = Object.freeze([
  cat({
    case_type_id: "lease_deposit_repair", label: "租賃押金／修繕", domain: "civil",
    keywords: ["押金", "租賃", "租約", "房東", "承租", "出租", "修繕", "漏水", "退租", "租金"],
    issue_tree: [
      issue("ld-1", "押金返還", [["ld-1-1", "租期屆滿或終止後是否已交還房屋"], ["ld-1-2", "出租人主張抵扣的項目與金額是否有依據"]]),
      issue("ld-2", "修繕義務與費用", [["ld-2-1", "損壞原因與責任歸屬"], ["ld-2-2", "是否曾通知修繕及通知方式"]]),
      issue("ld-3", "租約終止與欠租", [["ld-3-1", "終止事由與程序"], ["ld-3-2", "欠租金額計算"]]),
    ],
    required_evidence_checklist: [ev("ld-e1", "租賃契約及附件"), ev("ld-e2", "押金支付紀錄"), ev("ld-e3", "交屋／點交紀錄或照片"), ev("ld-e4", "修繕通知與往來訊息"), ev("ld-e5", "修繕費用單據"), ev("ld-e6", "租金支付紀錄")],
    common_opponent_defenses: ["押金已抵扣欠租或損害賠償", "損壞是承租人使用不當造成", "承租人未完成點交", "修繕請求未經通知"],
    statute_lookup_topics: [topic("租賃契約與押金"), topic("租賃物修繕義務"), topic("租賃終止"), topic("損害賠償範圍")],
  }),
  cat({
    case_type_id: "traffic_accident_tort", label: "車禍侵權", domain: "civil",
    keywords: ["車禍", "交通事故", "肇事", "擦撞", "追撞", "行車", "機車", "過失傷害"],
    issue_tree: [
      issue("ta-1", "肇事責任與過失比例", [["ta-1-1", "事故經過與現場跡證"], ["ta-1-2", "是否有鑑定或初步分析意見"]]),
      issue("ta-2", "損害賠償項目", [["ta-2-1", "醫療與復健費用"], ["ta-2-2", "工作損失"], ["ta-2-3", "車輛或其他財物損失"], ["ta-2-4", "非財產上損害"]]),
      issue("ta-3", "請求期間與程序", [["ta-3-1", "事故日期與知悉日期"], ["ta-3-2", "是否已進入調解或訴訟"]]),
    ],
    required_evidence_checklist: [ev("ta-e1", "道路交通事故初步分析研判或現場圖"), ev("ta-e2", "現場照片或行車紀錄影像"), ev("ta-e3", "診斷證明與醫療費用收據"), ev("ta-e4", "工作損失證明"), ev("ta-e5", "修車估價或發票"), ev("ta-e6", "保險理賠往來資料")],
    common_opponent_defenses: ["對方與有過失", "損害金額過高或與事故無因果關係", "已罹於請求期間", "已和解或已領取保險給付"],
    statute_lookup_topics: [topic("侵權行為損害賠償"), topic("過失相抵"), topic("損害賠償請求期間"), topic("道路交通相關規範")],
  }),
  cat({
    case_type_id: "consumer_dispute", label: "消費糾紛", domain: "civil",
    keywords: ["消費", "商品", "網購", "退貨", "瑕疵", "業者", "服務糾紛", "預付型"],
    issue_tree: [
      issue("cd-1", "商品或服務瑕疵", [["cd-1-1", "瑕疵內容與發現時間"], ["cd-1-2", "是否已通知業者"]]),
      issue("cd-2", "契約解除或退款", [["cd-2-1", "交易方式（例如通訊交易）"], ["cd-2-2", "退款或解約條件"]]),
      issue("cd-3", "申訴與爭議處理程序", [["cd-3-1", "是否已向業者或主管機關申訴"]]),
    ],
    required_evidence_checklist: [ev("cd-e1", "訂單、契約或收據"), ev("cd-e2", "付款紀錄"), ev("cd-e3", "商品或服務瑕疵照片"), ev("cd-e4", "與業者往來訊息"), ev("cd-e5", "申訴紀錄")],
    common_opponent_defenses: ["商品無瑕疵或屬正常耗損", "消費者使用不當", "已超過約定退換期間", "定型化契約已約定不退費"],
    statute_lookup_topics: [topic("消費者保護"), topic("買賣瑕疵擔保"), topic("定型化契約"), topic("通訊交易解除權")],
  }),
  cat({
    case_type_id: "loan_promissory_note", label: "借貸／本票", domain: "civil",
    keywords: ["借貸", "借款", "借據", "本票", "欠款", "還款", "利息", "票款"],
    issue_tree: [
      issue("lp-1", "借貸關係是否成立", [["lp-1-1", "金錢交付事實"], ["lp-1-2", "借貸合意的證明"]]),
      issue("lp-2", "清償與餘額", [["lp-2-1", "已清償金額與日期"], ["lp-2-2", "利息約定"]]),
      issue("lp-3", "票據權利與程序", [["lp-3-1", "本票形式要件是否完整"], ["lp-3-2", "是否聲請本票裁定"], ["lp-3-3", "請求期間"]]),
    ],
    required_evidence_checklist: [ev("lp-e1", "借據或借款契約"), ev("lp-e2", "本票正本影本"), ev("lp-e3", "匯款或交付紀錄"), ev("lp-e4", "還款紀錄"), ev("lp-e5", "催告或往來訊息")],
    common_opponent_defenses: ["款項是贈與或投資而非借貸", "已經清償", "票據非本人簽發或遭變造", "已罹於請求期間", "利息約定超過法定限制"],
    statute_lookup_topics: [topic("消費借貸"), topic("利息限制"), topic("票據本票"), topic("請求期間")],
  }),
  cat({
    case_type_id: "labor_severance_overtime", label: "勞資資遣／加班費", domain: "labor",
    keywords: ["資遣", "加班", "加班費", "解僱", "勞工", "雇主", "薪水", "工資", "特休"],
    issue_tree: [
      issue("ls-1", "終止勞動契約的事由", [["ls-1-1", "雇主終止的理由與程序"], ["ls-1-2", "是否屬於可請求資遣費的情形"]]),
      issue("ls-2", "資遣費與預告工資", [["ls-2-1", "年資與平均工資計算"]]),
      issue("ls-3", "加班費與工資", [["ls-3-1", "出勤紀錄與加班時數"], ["ls-3-2", "工資計算方式"]]),
      issue("ls-4", "爭議處理程序", [["ls-4-1", "是否已申請勞資爭議調解"], ["ls-4-2", "請求期間"]]),
    ],
    required_evidence_checklist: [ev("ls-e1", "勞動契約或到職資料"), ev("ls-e2", "薪資單與轉帳紀錄"), ev("ls-e3", "出勤或打卡紀錄"), ev("ls-e4", "資遣或解僱通知"), ev("ls-e5", "加班指示或工作訊息"), ev("ls-e6", "勞資爭議調解紀錄")],
    common_opponent_defenses: ["勞工自願離職", "終止符合法定事由", "加班未經核准", "工資已包含加班費", "請求已罹於期間"],
    statute_lookup_topics: [topic("勞動契約終止與資遣費"), topic("工資與加班費"), topic("出勤紀錄"), topic("勞資爭議處理")],
  }),
  cat({
    case_type_id: "defamation_intimidation", label: "妨害名譽／恐嚇", domain: "criminal",
    keywords: ["妨害名譽", "誹謗", "公然侮辱", "侮辱", "恐嚇", "恐嚇危害安全", "網友留言"],
    issue_tree: [
      issue("di-1", "言論內容與散布方式", [["di-1-1", "言論是否指向特定人"], ["di-1-2", "公開程度與散布範圍"]]),
      issue("di-2", "恐嚇內容", [["di-2-1", "是否以加害生命、身體等事項通知"], ["di-2-2", "是否使人心生畏懼"]]),
      issue("di-3", "程序事項", [["di-3-1", "告訴期間"], ["di-3-2", "行為人身分是否可特定"]]),
    ],
    required_evidence_checklist: [ev("di-e1", "言論或訊息截圖（含時間與帳號）"), ev("di-e2", "原始網址或對話紀錄"), ev("di-e3", "證人資料"), ev("di-e4", "報案或告訴紀錄")],
    common_opponent_defenses: ["言論屬意見表達或可受公評之事", "內容與事實相符且與公共利益有關", "非針對特定人", "不構成恐嚇"],
    statute_lookup_topics: [topic("妨害名譽"), topic("誹謗與真實性抗辯"), topic("恐嚇危害安全"), topic("告訴期間")],
  }),
  cat({
    case_type_id: "fraud_mule_account", label: "詐欺／人頭帳戶", domain: "criminal",
    keywords: ["詐欺", "詐騙", "人頭帳戶", "帳戶", "警示帳戶", "洗錢", "被騙", "交付帳戶"],
    issue_tree: [
      issue("fm-1", "被害人角度：受騙經過與金流", [["fm-1-1", "詐術內容"], ["fm-1-2", "匯款流向"]]),
      issue("fm-2", "帳戶提供者角度：交付帳戶的原因與認識", [["fm-2-1", "交付原因與對象"], ["fm-2-2", "是否知悉或可得而知帳戶將被不法使用"]]),
      issue("fm-3", "帳戶警示與後續程序", [["fm-3-1", "警示或凍結通知"], ["fm-3-2", "是否收到傳喚或起訴"]]),
    ],
    required_evidence_checklist: [ev("fm-e1", "對話或通話紀錄"), ev("fm-e2", "匯款或交易明細"), ev("fm-e3", "帳戶警示通知"), ev("fm-e4", "交付帳戶的往來紀錄"), ev("fm-e5", "報案紀錄")],
    common_opponent_defenses: ["無詐欺故意", "交付帳戶有正當理由", "僅為幫助行為且不知情", "被害人與有疏失"],
    statute_lookup_topics: [topic("詐欺罪"), topic("洗錢防制與帳戶交付"), topic("幫助犯"), topic("犯罪所得返還")],
  }),
  cat({
    case_type_id: "divorce_custody_support", label: "離婚／監護／扶養費", domain: "family",
    keywords: ["離婚", "監護", "親權", "扶養", "扶養費", "會面交往", "贍養費", "子女"],
    issue_tree: [
      issue("dc-1", "離婚事由與方式", [["dc-1-1", "協議或裁判離婚"], ["dc-1-2", "婚姻破綻相關事實"]]),
      issue("dc-2", "未成年子女親權", [["dc-2-1", "子女最佳利益相關事實"], ["dc-2-2", "照顧現況與會面交往"]]),
      issue("dc-3", "扶養費", [["dc-3-1", "扶養需要與雙方負擔能力"], ["dc-3-2", "已支付或未支付情形"]]),
    ],
    required_evidence_checklist: [ev("dc-e1", "戶籍或身分資料"), ev("dc-e2", "離婚協議或相關文件"), ev("dc-e3", "子女照顧紀錄"), ev("dc-e4", "收入與財產資料"), ev("dc-e5", "扶養費支付紀錄"), ev("dc-e6", "相關事件證據或訊息")],
    common_opponent_defenses: ["無離婚事由或對方亦有責任", "對方不適任照顧子女", "扶養費請求金額過高", "已支付扶養費"],
    statute_lookup_topics: [topic("離婚"), topic("未成年子女親權與會面交往"), topic("扶養義務與扶養費"), topic("家事事件程序")],
  }),
  cat({
    case_type_id: "commercial_contract_breach", label: "商事契約／買賣承攬／合資違約", domain: "civil",
    keywords: ["商事契約", "商事", "供貨", "供應商", "採購", "採購單", "報價單", "承攬", "承攬人", "定作人", "合資", "出資", "違約金", "交貨", "貨款", "買賣契約", "驗收", "遲延交貨", "給付遲延"],
    issue_tree: [
      issue("cc-1", "契約成立與生效", [["cc-1-1", "要約、承諾與契約文件"], ["cc-1-2", "契約類型（買賣、承攬、合資或其他）"]]),
      issue("cc-2", "給付遲延、不完全給付與瑕疵擔保", [["cc-2-1", "約定給付內容與期限"], ["cc-2-2", "遲延或瑕疵的具體情形"]]),
      issue("cc-3", "驗收與通知義務", [["cc-3-1", "驗收結果與紀錄"], ["cc-3-2", "瑕疵通知的時間與方式"]]),
      issue("cc-4", "解除或終止契約要件", [["cc-4-1", "催告與解除或終止的表示"], ["cc-4-2", "解除或終止後的返還與結算"]]),
      issue("cc-5", "違約金過高酌減檢核點", [["cc-5-1", "約定違約金的性質"], ["cc-5-2", "與實際損害的比例"], ["cc-5-3", "履約程度"]]),
      issue("cc-6", "損害賠償與可得利益範圍", [["cc-6-1", "實際支出與損失憑證"], ["cc-6-2", "可得利益的計算依據"]]),
      issue("cc-7", "合資出資與損益結算", [["cc-7-1", "出資約定與實際出資"], ["cc-7-2", "損益分配與結算資料"]]),
    ],
    required_evidence_checklist: [
      ev("cc-e1", "商事契約／採購單／報價單／合資協議"), ev("cc-e2", "驗收單／交貨簽收單"), ev("cc-e3", "瑕疵通知或催告函／存證信函"),
      ev("cc-e4", "匯款／發票／對帳單"), ev("cc-e5", "損害或實際支出憑證"),
    ],
    common_opponent_defenses: ["不可歸責或不可抗力", "買方或定作人未即時檢驗通知", "違約金過高請求酌減", "同時履行抗辯", "抵銷抗辯", "合資風險共擔"],
    statute_lookup_topics: [topic("買賣契約與瑕疵擔保"), topic("承攬契約與工作瑕疵"), topic("合夥與合資關係"), topic("違約金與酌減"), topic("給付遲延與解除契約"), topic("損害賠償範圍")],
  }),
].map((c) => Object.freeze(c)));

export const TW_ISSUE_TAXONOMY_IDS = Object.freeze(TW_ISSUE_TAXONOMY.map((c) => c.case_type_id));

function clone(v) { return JSON.parse(JSON.stringify(v)); }
const txt = (v) => (typeof v === "string" ? v.trim() : "");

function jurisdictionGuard(options = {}) {
  const j = txt(options.jurisdiction) || "TW";
  const check = checkTwFormulaApplicability(j);
  const tw = check.tw_formula_blocked !== true;
  return tw
    ? { jurisdiction: j, tw_taxonomy_applicable: true, cross_border_jurisdiction_warning: null }
    : { jurisdiction: j, tw_taxonomy_applicable: false, cross_border_jurisdiction_warning: check.cross_border_jurisdiction_warning || "非臺灣法域：臺灣爭點分類不得當作準據法，須由該法域專業人員覆核。", governing_law_notice: check.governing_law_notice || null, verification_status: "REQUIRES REVIEW" };
}

function meta(guard) {
  return { execution_status: "RULE_ONLY", verification_status: "REQUIRES REVIEW", statute_text_pending_bot02: true, requires_human_review: true, ai_reasoning_performed: false, ...guard };
}

export function listIssueTaxonomies(options = {}) {
  const guard = jurisdictionGuard(options);
  return {
    count: TW_ISSUE_TAXONOMY.length,
    categories: TW_ISSUE_TAXONOMY.map((c) => ({ case_type_id: c.case_type_id, label: c.label, domain: c.domain })),
    ...meta(guard),
  };
}

export function getIssueTaxonomy(id, options = {}) {
  const guard = jurisdictionGuard(options);
  const found = TW_ISSUE_TAXONOMY.find((c) => c.case_type_id === txt(id));
  if (!found) return { ok: false, error: { code: "UNKNOWN_CASE_TYPE", message: "未知的案件類型：" + id, supported: [...TW_ISSUE_TAXONOMY_IDS] }, ...meta(guard) };
  return { ok: true, taxonomy: clone(found), ...meta(guard) };
}

function caseText(q) {
  if (typeof q === "string") return q;
  if (!q || typeof q !== "object") return "";
  const c = q.case && typeof q.case === "object" ? q.case : q;
  const parts = [c.case_summary, c.message, c.query, c.case_type];
  for (const f of Array.isArray(c.facts) ? c.facts : []) parts.push(typeof f === "string" ? f : f && f.statement);
  for (const cl of Array.isArray(c.claims) ? c.claims : []) parts.push(typeof cl === "string" ? cl : cl && cl.statement);
  return parts.filter((x) => typeof x === "string").join("\n");
}

/** 依關鍵詞比對最相符的案件類型；只是分類提示，不是法律判斷。 */
export function matchIssueTaxonomy(queryOrCase, options = {}) {
  const jurisdiction = options.jurisdiction || (queryOrCase && typeof queryOrCase === "object" && (queryOrCase.jurisdiction || (queryOrCase.case && queryOrCase.case.jurisdiction))) || "TW";
  const guard = jurisdictionGuard({ jurisdiction });
  const text = caseText(queryOrCase);
  const scored = TW_ISSUE_TAXONOMY.map((c) => {
    const hits = c.keywords.filter((k) => text.includes(k));
    return { case_type_id: c.case_type_id, label: c.label, domain: c.domain, score: hits.length, matched_keywords: hits };
  }).sort((a, b) => b.score - a.score || a.case_type_id.localeCompare(b.case_type_id));
  const best = scored[0] && scored[0].score > 0 ? scored[0] : null;
  return {
    matched: !!best,
    best_match: best,
    candidates: scored.filter((s) => s.score > 0),
    taxonomy: best && guard.tw_taxonomy_applicable ? clone(TW_ISSUE_TAXONOMY.find((c) => c.case_type_id === best.case_type_id)) : null,
    note: "關鍵詞分類僅供整理爭點使用，不代表案件定性或法律結論。",
    ...meta(guard),
  };
}
