/**
 * AIVAULT AI Lawyer — Wave 6 contracts (Bot 04). Pure logic, no network.
 * - Opponent brief rebuttal analysis: ported from Bot 03 Wave 15
 *   (origin/feat/ai-lawyer-bot03-reasoning d0195aa6, analysis/opponent-brief-analyzer.mjs).
 *   Frontend difference: authorities cited by the opponent are ALWAYS shown as NOT VERIFIED
 *   (never CONFIRMED), per Bot 04 Wave 6 requirement.
 * - Issue taxonomy (9 categories incl. commercial_contract_breach): copied verbatim from
 *   Bot 03 Wave 15 rules/tw-issue-taxonomy.mjs.
 * - Compulsory execution fee: Bot 03 Wave 14 rules/tw-court-fee-estimator.mjs (強制執行法第 28-2 條).
 * - Fee statute provenance: Bot 02 Wave 10 data/ai-lawyer/verified-fee-statutes-snapshot.json (31506f6b).
 */
import { getLegalDisclaimers } from "./wave5-contracts.js";

export const NOT_LICENSED_ATTORNEY_DISCLAIMER =
  "本內容為 AI 輔助之法律分析草稿，並非由持牌律師提供之法律意見，亦不構成律師與當事人關係；不得冒充持牌律師。使用或提交前必須經合格專業人員人工覆核。";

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

/* ---------------- opponent brief analyzer (Bot 03 Wave 15) ---------------- */

export const OPPONENT_BRIEF_TYPES = Object.freeze({ complaint: "起訴狀", answer: "答辯狀", legal_notice: "存證信函", other: "其他" });

const list = (v) => (Array.isArray(v) ? v : []);
const txt = (v) => (typeof v === "string" ? v.trim() : "");

const STATUTE_RE = /(?:(?![依按據援引及與和或參查見如])[\u4e00-\u9fff]){1,12}?(?:法|條例|規則|辦法)第\s*[0-9０-９一二三四五六七八九十百千]+\s*條(?:之\s*[0-9０-９一二三四五六七八九十]+)?/g;
const CASE_NO_RE = /(?:(?:(?![依按據援引及與和或參查見如條])[\u4e00-\u9fff]){2,12}法院)?\s*[0-9０-９]{2,3}\s*年度\s*[\u4e00-\u9fff]{1,6}\s*字\s*第\s*[0-9０-９]+\s*號/g;
const DATE_RE = /(?:(\d{4})[\/\-年]|(\d{2,3})\s*年)\s*(\d{1,2})\s*[\/\-月]\s*(\d{1,2})\s*日?/g;
const AMOUNT_RE = /(?:新臺幣|新台幣|NT\$)?\s*([0-9０-９][0-9０-９,，]*)\s*(萬)?\s*元/g;
const DENIAL_RE = /(否認|並無|未曾|沒有|不實|並未)/;

const norm = (s) => String(s ?? "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\s+/g, "");

function briefConfirmed(input) {
  const stage = txt(input.evidence_stage);
  const vs = txt(input.verification_status);
  return input.confirmed_by_user === true && (stage === "" || stage === "CONFIRMED_EVIDENCE") || (stage === "CONFIRMED_EVIDENCE" && (vs === "CONFIRMED" || input.confirmed_by_user === true));
}

function splitSentences(text) {
  return text.split(/(?<=[。！？!?\n])/).map((s) => s.trim()).filter((s) => s.length >= 4);
}

function datesIn(s) {
  const out = [];
  for (const m of s.matchAll(DATE_RE)) {
    const y = m[1] ? Number(m[1]) : Number(m[2]) + 1911;
    out.push(y + "-" + String(Number(m[3])).padStart(2, "0") + "-" + String(Number(m[4])).padStart(2, "0"));
  }
  return out;
}

function amountsIn(s) {
  const out = [];
  for (const m of s.matchAll(AMOUNT_RE)) {
    let n = Number(norm(m[1]).replace(/[,，]/g, ""));
    if (m[2]) n *= 10000;
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

function ourDates(input) {
  return list(input.our_timeline).map((e, i) => ({ id: txt(e && (e.event_id ?? e.id)) || "tl-" + (i + 1), date: txt(e && e.date).slice(0, 10), description: txt(e && (e.description ?? e.event ?? e.title)) })).filter((e) => e.date);
}

function ourAmountRecords(input) {
  const out = [];
  for (const [kind, arr] of [["evidence", list(input.our_evidence)], ["fact", list(input.our_facts)]]) {
    arr.forEach((r, i) => {
      const t = typeof r === "string" ? r : txt(r && (r.description ?? r.statement ?? r.ocr_text ?? r.text ?? r.title));
      const amts = typeof r === "object" && r && typeof r.amount === "number" ? [r.amount, ...amountsIn(t)] : amountsIn(t);
      if (amts.length) out.push({ kind, id: txt(r && (r.id ?? r.evidence_id ?? r.fact_id)) || kind + "-" + (i + 1), text: t, amounts: amts });
    });
  }
  return out;
}

export const OPPONENT_AUTHORITY_NOTE = "對造書狀提及的引用，未經 Bot 02 或官方來源查證；不代表該法條或裁判存在或其內容如對造所述。";
export const DOWNGRADE_NOTICE = "對造書狀尚未經使用者確認為已確認證據；此內容視為轉述，不得當作已確認的文件記載。";

/**
 * Frontend input mapping:
 *  - source "pasted": always CLIENT_STATEMENT.
 *  - source "document": DOCUMENT_RECORD only when the imported document's evidenceTier is CONFIRMED_EVIDENCE.
 */
export function analyzeOpponentBrief(input = {}, options = {}) {
  const x = input && typeof input === "object" ? input : { brief_text: String(input ?? "") };
  const rec = x.opponent_brief && typeof x.opponent_brief === "object" ? x.opponent_brief : x;
  const text = txt(rec.brief_text) || txt(x.opponent_brief_text) || (typeof x.opponent_brief === "string" ? x.opponent_brief : "");
  const briefType = OPPONENT_BRIEF_TYPES[rec.brief_type] ? rec.brief_type : "other";
  const jurisdiction = txt(options.jurisdiction) || txt(rec.jurisdiction) || txt(x.jurisdiction) || "TW";
  const source = txt(rec.source) || "pasted";
  const confirmed = source !== "pasted" && briefConfirmed(rec);
  const origin = confirmed ? "DOCUMENT_RECORD" : "CLIENT_STATEMENT";
  const sentences = splitSentences(text);

  const opponent_claims = sentences
    .filter((s) => !/^(此致|中\s*華\s*民\s*國)/.test(s))
    .map((s, i) => ({
      claim_id: "opp-claim-" + (i + 1),
      text: s,
      claim_kind: /(民法|刑法|法第|條)/.test(s) ? "legal" : "factual",
      denial: DENIAL_RE.test(s),
      origin_type: origin,
      source_ref_id: txt(rec.brief_id) || "opponent-brief",
      verification_status: confirmed ? "REQUIRES REVIEW" : "NOT VERIFIED",
      ...(confirmed ? {} : { unconfirmed_downgrade_notice: DOWNGRADE_NOTICE }),
    }));

  const authorities = [];
  const seen = new Set();
  for (const [kind, re] of [["statute", STATUTE_RE], ["court_case_number", CASE_NO_RE]]) {
    for (const m of text.matchAll(re)) {
      const cite = m[0].trim();
      const key = kind + "|" + norm(cite);
      if (seen.has(key)) continue;
      seen.add(key);
      authorities.push({
        authority_id: "opp-auth-" + (authorities.length + 1),
        kind,
        citation: cite,
        mentioned_by: "opponent_brief",
        origin_type: origin,
        verification_status: "NOT VERIFIED",
        badge_tone: kind === "statute" ? "red" : "yellow",
        requires_bot02_or_official_verification: true,
        note: OPPONENT_AUTHORITY_NOTE,
      });
    }
  }

  const conflicts = [];
  const tl = ourDates(x);
  const ourTlDates = new Set(tl.map((e) => e.date));
  const amounts = ourAmountRecords(x);
  const ourAmounts = new Set(amounts.flatMap((a) => a.amounts));
  for (const s of sentences) {
    for (const d of datesIn(s)) {
      if (ourTlDates.size && !ourTlDates.has(d)) {
        conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "date_not_in_our_timeline", opponent_text: s, opponent_date: d, our_timeline_dates: [...ourTlDates], origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
      }
    }
    for (const a of amountsIn(s)) {
      if (ourAmounts.size && !ourAmounts.has(a)) {
        conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "amount_mismatch", opponent_text: s, opponent_amount_twd: a, our_amounts_twd: [...ourAmounts], our_record_ids: amounts.map((r) => r.id), origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
      }
    }
    if (DENIAL_RE.test(s)) {
      const hits = [...list(x.our_facts).map((f, i) => ({ id: txt(f && f.id) || "fact-" + (i + 1), t: typeof f === "string" ? f : txt(f && f.statement) })), ...list(x.our_evidence).map((e, i) => ({ id: txt(e && (e.id ?? e.evidence_id)) || "evidence-" + (i + 1), t: typeof e === "string" ? e : txt(e && (e.description ?? e.ocr_text)) }))]
        .filter((r) => r.t && [...r.t.replace(/（.*?）/g, "")].some((_, k, arr) => k + 2 <= arr.length && s.includes(arr.slice(k, k + 2).join("")) && !/否認|並無/.test(arr.slice(k, k + 2).join(""))));
      if (hits.length) conflicts.push({ conflict_id: "opp-conf-" + (conflicts.length + 1), kind: "factual_denial", opponent_text: s, our_related_ids: [...new Set(hits.map((h) => h.id))], origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" });
    }
  }

  const rebuttal_angles = [];
  const angle = (basis, text2, refs) => rebuttal_angles.push({ angle_id: "reb-" + (rebuttal_angles.length + 1), basis, suggestion: text2, related_ids: refs, execution_status: "RULE_ONLY", origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW", requires_human_review: true });
  for (const c of conflicts) {
    if (c.kind === "date_not_in_our_timeline") angle("timeline", "對造提到的日期 " + c.opponent_date + " 不在我方時間軸中，可核對原始文件並要求對造說明日期依據。", [c.conflict_id]);
    if (c.kind === "amount_mismatch") angle("amount", "對造提到的金額 " + c.opponent_amount_twd + " 與我方紀錄不同，可提出匯款、發票或對帳單核對。", [c.conflict_id]);
    if (c.kind === "factual_denial") angle("denial", "對造否認的事實與我方事實或證據相關，可整理對應證據並說明其來源。", [c.conflict_id]);
  }
  const unverified = authorities.filter((a) => a.verification_status !== "CONFIRMED");
  if (unverified.length) angle("citation", "對造引用的 " + unverified.length + " 項法條或字號尚未查證，可請其提出原文，並交由 Bot 02 或官方來源核對。", unverified.map((a) => a.authority_id));
  if (!rebuttal_angles.length) angle("general", "逐項比對對造主張與我方事實、證據，列出需要補充說明或證據的部分。", []);

  const supplemental = [
    { item_id: "sup-1", label: "對造書狀原本或完整影本", reason: "確認對造主張與引用的完整內容" },
    ...(conflicts.some((c) => c.kind === "date_not_in_our_timeline") ? [{ item_id: "sup-2", label: "能證明相關日期的原始文件（契約、簽收、送達紀錄）", reason: "核對日期衝突" }] : []),
    ...(conflicts.some((c) => c.kind === "amount_mismatch") ? [{ item_id: "sup-3", label: "匯款紀錄、發票或對帳單", reason: "核對金額衝突" }] : []),
    ...(unverified.length ? [{ item_id: "sup-4", label: "對造所引法條或裁判的原文", reason: "查證對造引用" }] : []),
  ].map((s) => ({ ...s, document_existence_does_not_prove_authenticity: true, execution_status: "RULE_ONLY", origin_type: "AI_INFERENCE", verification_status: "REQUIRES REVIEW" }));

  const result = {
    analyzer_version: "opponent-brief-analyzer-v1",
    brief_type: briefType,
    brief_type_label: OPPONENT_BRIEF_TYPES[briefType],
    brief_source: source,
    brief_evidence_stage: txt(rec.evidence_stage) || null,
    brief_confirmed: confirmed,
    brief_origin_type: origin,
    ...(confirmed ? {} : { unconfirmed_downgrade_notice: source === "pasted" ? "貼上的文字未經文件確認：擷取的主張標示為 CLIENT_STATEMENT，且 verification_status 為 NOT VERIFIED。" : "對造書狀未確認（" + (txt(rec.evidence_stage) || "未標示證據層級") + "）：擷取的主張標示為 CLIENT_STATEMENT，且 verification_status 為 NOT VERIFIED。" }),
    brief_present: Boolean(text),
    jurisdiction,
    opponent_claims,
    opponent_cited_authorities: authorities,
    unverified_opponent_citations: unverified.map((a) => ({ authority_id: a.authority_id, citation: a.citation, kind: a.kind, verification_status: "NOT VERIFIED" })),
    conflicts_with_our_case: conflicts,
    rebuttal_angles,
    supplemental_evidence_checklist: supplemental,
    execution_status: "RULE_ONLY",
    verification_status: "REQUIRES REVIEW",
    requires_human_review: true,
    no_win_rate_prediction: true,
    no_win_rate_notice: "無勝訴率：本分析不提供任何勝訴率或勝敗機率百分比。",
    no_deterministic_ruling_prediction: true,
    not_licensed_attorney_disclaimer: NOT_LICENSED_ATTORNEY_DISCLAIMER,
    jurisdiction_disclaimer_bundle: getLegalDisclaimers(jurisdiction),
    ai_reasoning_performed: false,
    external_calls: 0,
  };
  return result;
}

/** Invariant check: no win-rate / probability percentage anywhere in the analysis. */
export function containsWinRate(value) {
  const s = JSON.stringify(value ?? "");
  return /勝訴率\s*[:：]?\s*\d|勝訴(機率|機會)\s*[:：]?\s*\d|\d+(\.\d+)?\s*%\s*(的)?勝|win[_ ]?(rate|probability)\"?\s*:\s*\d/i.test(s.replace(/無勝訴率[^"]*/g, ""));
}

/* ---------------- issue taxonomy helpers (Bot 03 Wave 15) ---------------- */

export const TW_ISSUE_TAXONOMY_IDS = Object.freeze(TW_ISSUE_TAXONOMY.map((c) => c.case_type_id));

export function getIssueTaxonomy(id) {
  return TW_ISSUE_TAXONOMY.find((c) => c.case_type_id === String(id || "").trim()) || null;
}

export function matchIssueTaxonomy(text) {
  const t = String(text || "");
  const scored = TW_ISSUE_TAXONOMY.map((c) => ({ case_type_id: c.case_type_id, label: c.label, matched_keywords: c.keywords.filter((k) => t.includes(k)) }))
    .map((c) => ({ ...c, score: c.matched_keywords.length }))
    .sort((a, b) => b.score - a.score || a.case_type_id.localeCompare(b.case_type_id));
  return { best_match: scored[0] && scored[0].score > 0 ? scored[0] : null, candidates: scored.filter((s) => s.score > 0), execution_status: "RULE_ONLY", verification_status: "REQUIRES REVIEW" };
}

/* ---------------- fee statute provenance (Bot 02 Wave 10 snapshot) ---------------- */

export const FEE_STATUTES_SNAPSHOT = Object.freeze({
  snapshot_version: "verified-fee-statutes-snapshot-v1",
  source_dataset: "全國法規資料庫 OpenAPI ChLaw.json",
  source_update_date: "2026/12/11 上午 12:00:00",
  source_file_sha256: "42402269250e87bac5a65b981f469e4fd897ebdc7a28ea57c498521fab02894d",
  snapshot_sha256: "7b37cde265f481d535914adb54a81c96ef70b6135748cd2b1b925c828f6444b1",
  verification_status: "NOT VERIFIED",
  verification_note: "文字逐字取自全國法規資料庫開放資料；尚未與總統府公報逐字核對",
  articles: Object.freeze({
    "77-13": Object.freeze({ law_name: "民事訴訟法", article_no_raw: "第 77-13 條", content_sha256: "582a07f30e52f84035c35dab380863e759d03c9756cf01bbfb4738cdfd1acfc5" }),
    "77-16": Object.freeze({ law_name: "民事訴訟法", article_no_raw: "第 77-16 條", content_sha256: "fcbceafcf1414786f7b1c32f77a2d99fcdd54a7cc643a0ea2c6d34e4e023e258" }),
    "77-19": Object.freeze({ law_name: "民事訴訟法", article_no_raw: "第 77-19 條", content_sha256: "a1944440be216707b61a6943ea0a6a0b75cf26fa8518b0d0ba57d33b24aedcee" }),
    "77-20": Object.freeze({ law_name: "民事訴訟法", article_no_raw: "第 77-20 條", content_sha256: "9f6a0ca8c1697576dea7c992fc8a403be14ca60b6690e83d5779339e7ddb27c0" }),
    "28-2": Object.freeze({ law_name: "強制執行法", article_no_raw: "第 28-2 條", content_sha256: "7de9385aa6c22eaee6eb42d472cb9ee8b69e7eaa01006d22d0771de841ee75d1" }),
  }),
});

export const FEE_TYPE_ARTICLE_KEYS = Object.freeze({
  civil_first_property: ["77-13"],
  civil_first_non_property: [],
  appeal_property: ["77-16", "77-13"],
  appeal_non_property: ["77-16"],
  mediation_property: ["77-20"],
  mediation_non_property: ["77-20"],
  payment_order: ["77-19"],
  provisional_attachment: ["77-19"],
  compulsory_execution: ["28-2"],
  compulsory_execution_non_monetary: ["28-2"],
});

export const PENDING_GAZETTE_REVIEW = "NOT VERIFIED（待公報人工複核）";

export function feeStatuteProvenance(feeTypeId) {
  const keys = FEE_TYPE_ARTICLE_KEYS[feeTypeId] || [];
  const articles = keys.map((k) => ({ article_key: k, ...FEE_STATUTES_SNAPSHOT.articles[k], citation: FEE_STATUTES_SNAPSHOT.articles[k].law_name + FEE_STATUTES_SNAPSHOT.articles[k].article_no_raw }));
  return {
    fee_type: feeTypeId,
    articles,
    in_snapshot: articles.length > 0,
    missing_note: articles.length ? null : (feeTypeId === "civil_first_non_property" ? "《民事訴訟法》第 77-14 條不在 Bot 02 Wave 10 快照中，無 SHA-256 摘要。" : "此費用類型沒有對應的快照條文。"),
    snapshot_version: FEE_STATUTES_SNAPSHOT.snapshot_version,
    snapshot_sha256: FEE_STATUTES_SNAPSHOT.snapshot_sha256,
    execution_status: "RULE_ONLY",
    verification_status: "NOT VERIFIED",
    verification_marker: PENDING_GAZETTE_REVIEW,
    verification_note: FEE_STATUTES_SNAPSHOT.verification_note,
  };
}

/* ---------------- compulsory execution fee (Bot 03 Wave 19, 強制執行法第 28-2 條) ---------------- */
/* Wave 19：依 Bot 02 31506f6b 快照《強制執行法》第 28-2 條逐字：「每百元收七角，其畸零之數不滿百元者，以百元計算」。 */

export const COMPULSORY_EXECUTION_RULE = Object.freeze({ exempt_below: 5000, fee_per_100: 0.7, rounding_unit: 100, rate: 0.007, non_monetary_reference_fee: 3000 });
export const COMPULSORY_EXECUTION_BASIS = "《強制執行法》第 28-2 條";

export const EXECUTION_ROUNDING_RULE = Object.freeze({
  statutory_basis: "《強制執行法》第 28-2 條",
  verbatim_rule: "民事強制執行，其執行標的金額或價額未滿新臺幣五千元者，免徵執行費；新臺幣五千元以上者，每百元收七角，其畸零之數不滿百元者，以百元計算。",
  exempt_below_twd: 5000,
  fee_per_100_twd: 0.7,
  rounding_unit_twd: 100,
  rounding_method: "ceil_to_100",
  verbatim_source: "Bot 02 verified-fee-statutes-snapshot.json @ 31506f6b",
});

function parseAmount(v) {
  if (v === undefined || v === null || v === "") return { ok: false, reason: "claim_amount_missing" };
  const n = typeof v === "number" ? v : typeof v === "string" && /^[\d,]+(\.\d+)?$/.test(v.trim()) ? Number(v.replace(/,/g, "")) : NaN;
  if (!Number.isFinite(n)) return { ok: false, reason: "claim_amount_invalid" };
  if (n < 0) return { ok: false, reason: "claim_amount_negative" };
  return { ok: true, amount: n };
}

/** Ported verbatim in behaviour from Bot 03 Wave 19 estimateCompulsoryExecutionFeeBase. */
export function estimateCompulsoryExecutionFee(amount, opts = {}) {
  const cfg = COMPULSORY_EXECUTION_RULE;
  const nonMonetary = { non_monetary_execution_reference_fee_twd: cfg.non_monetary_reference_fee, non_monetary_execution_note: "非因財產權而聲請強制執行者，另有參考定額；實際金額以司法院最新公告及法院裁定為準。" };
  if (opts.non_monetary_execution === true) {
    return { procedure: "compulsory_execution", calculation_status: "COMPUTED_REFERENCE_ONLY", estimated_fee_twd: cfg.non_monetary_reference_fee, breakdown: [{ tier: "non_monetary", formula: "非因財產權執行參考定額 " + cfg.non_monetary_reference_fee + " 元", subtotal: cfg.non_monetary_reference_fee }], rounding_basis: { ...EXECUTION_ROUNDING_RULE, applied: false, reason: "執行非財產案件為固定金額，不適用百元進位。" }, ...nonMonetary, statutory_basis: COMPULSORY_EXECUTION_BASIS, verification_status: "REQUIRES REVIEW" };
  }
  const a = parseAmount(amount);
  if (!a.ok) return { procedure: "compulsory_execution", calculation_status: "NOT_COMPUTED", reason: a.reason, estimated_fee_twd: null, breakdown: [], rounding_basis: { ...EXECUTION_ROUNDING_RULE, applied: false, reason: "未提供有效金額，未計算。" }, ...nonMonetary, statutory_basis: COMPULSORY_EXECUTION_BASIS, verification_status: "REQUIRES REVIEW" };
  const exempt = a.amount < cfg.exempt_below;
  const per100 = typeof cfg.fee_per_100 === "number" ? cfg.fee_per_100 : typeof cfg.rate === "number" ? Math.round(cfg.rate * 100 * 1000) / 1000 : 0.7;
  const unit = typeof cfg.rounding_unit === "number" && cfg.rounding_unit > 0 ? cfg.rounding_unit : 100;
  const units = exempt ? 0 : Math.ceil(a.amount / unit);
  const roundedBasis = units * unit;
  const fee = exempt ? 0 : Math.round(units * per100 * 100) / 100;
  const rounding_basis = {
    ...EXECUTION_ROUNDING_RULE,
    applied: !exempt,
    execution_amount_twd: a.amount,
    rounding_unit_twd: unit,
    units_of_100: units,
    rounded_basis_amount_twd: exempt ? null : roundedBasis,
    fee_per_100_twd: per100,
    formula: exempt ? "標的金額 " + a.amount + " 未滿 " + cfg.exempt_below + " 元，免徵" : "ceil(" + a.amount + " / " + unit + ") × " + per100 + " = " + units + " × " + per100 + " = " + fee,
    ...(exempt ? { reason: "未滿免徵門檻，不計算執行費。" } : {}),
  };
  return {
    procedure: "compulsory_execution", calculation_status: "COMPUTED_REFERENCE_ONLY",
    execution_amount_twd: a.amount, estimated_fee_twd: fee, exempt, rounding_basis,
    breakdown: [{ tier: exempt ? "exempt" : "rate", formula: rounding_basis.formula, subtotal: fee }],
    ...nonMonetary, statutory_basis: COMPULSORY_EXECUTION_BASIS, verification_status: "REQUIRES REVIEW",
  };
}
